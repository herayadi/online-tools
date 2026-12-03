(function (root) {
  'use strict';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / (1024 * 1024)).toFixed(2) + ' MB';
  }

  function dataUrlToUint8Array(dataUrl) {
    var commaIdx = dataUrl.indexOf(',');
    var base64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    if (typeof atob === 'function') {
      var binStr = atob(base64);
      var len = binStr.length;
      var bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      return bytes;
    }
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }

  /**
   * Detect document type from filename and header bytes.
   * Returns 'pdf' | 'docx' | 'doc-binary' | 'doc-html' | 'unknown'
   */
  function detectDocumentType(filename, bytes) {
    var name = String(filename || '').toLowerCase();
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);

    if (u8.length >= 4 && u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) {
      return 'pdf';
    }
    if (u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4b) {
      return 'docx';
    }
    if (
      u8.length >= 4 &&
      u8[0] === 0xd0 &&
      u8[1] === 0xcf &&
      u8[2] === 0x11 &&
      u8[3] === 0xe0
    ) {
      return 'doc-binary';
    }

    if (/\.pdf$/.test(name)) return 'pdf';
    if (/\.docx$/.test(name)) return 'docx';
    if (/\.doc$/.test(name)) return 'doc-binary';
    return 'unknown';
  }

  /**
   * Extract readable text paragraphs from a legacy binary .doc (OLE2) buffer
   * as a best-effort client-side fallback when Word saves in Word 97-2003 format.
   */
  function extractTextFromLegacyDoc(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
    if (u8.length === 0) return [];

    // Try UTF-16LE runs first (standard Word Unicode text)
    var runs = [];
    var current = '';
    for (var i = 0; i + 1 < u8.length; i += 2) {
      var code = u8[i] | (u8[i + 1] << 8);
      if (
        (code >= 32 && code <= 126) ||
        (code >= 160 && code <= 255) ||
        code === 10 ||
        code === 13 ||
        code === 9
      ) {
        current += code === 13 ? '\n' : String.fromCharCode(code);
      } else {
        if (current.trim().length >= 12) {
          runs.push(current.trim());
        }
        current = '';
      }
    }
    if (current.trim().length >= 12) {
      runs.push(current.trim());
    }

    // Fallback to ASCII runs if UTF-16LE yielded very little
    if (runs.join(' ').length < 40) {
      var asciiRuns = [];
      var curAscii = '';
      for (var j = 0; j < u8.length; j++) {
        var b = u8[j];
        if ((b >= 32 && b <= 126) || b === 10 || b === 13 || b === 9) {
          curAscii += b === 13 ? '\n' : String.fromCharCode(b);
        } else {
          if (curAscii.trim().length >= 16 && /[a-zA-Z]{3,}/.test(curAscii)) {
            asciiRuns.push(curAscii.trim());
          }
          curAscii = '';
        }
      }
      if (curAscii.trim().length >= 16 && /[a-zA-Z]{3,}/.test(curAscii)) {
        asciiRuns.push(curAscii.trim());
      }
      if (asciiRuns.length > runs.length) {
        runs = asciiRuns;
      }
    }

    // Filter out OLE metadata noise
    var filtered = [];
    var seen = {};
    for (var k = 0; k < runs.length; k++) {
      var line = runs[k].replace(/\s+/g, ' ').trim();
      if (
        !line ||
        line.length < 4 ||
        /^(Root Entry|WordDocument|1Table|0Table|SummaryInformation|DocumentSummaryInformation|Microsoft Word|Normal\.dotm?|Times New Roman|Calibri|Arial)/i.test(
          line
        )
      ) {
        continue;
      }
      if (!seen[line]) {
        seen[line] = true;
        filtered.push(line);
      }
    }
    return filtered;
  }

  /**
   * Remove light/paper background from signature ImageData pixels.
   * Preserves colored ink (e.g. blue pen) via chroma compensation and
   * applies smooth alpha feathering on stroke edges.
   *
   * @param {Uint8ClampedArray} data - RGBA pixel buffer (mutated in place)
   * @param {number} width
   * @param {number} height
   * @param {Object} options
   *   - enabled {boolean} default true
   *   - threshold {number} 0..255 whiteness cutoff (default 210)
   *   - softness {number} 0..80 feathering range (default 28)
   *   - inkColor {string} 'original' | 'black' | 'navy' | 'blue'
   */
  function removeSignatureBackground(data, width, height, options) {
    var opts = options || {};
    var enabled = opts.enabled !== false;
    var threshold = Number(opts.threshold != null ? opts.threshold : 210);
    var softness = Math.max(1, Number(opts.softness != null ? opts.softness : 28));
    var inkColor = String(opts.inkColor || 'original');

    var inkRgb = null;
    if (inkColor === 'black') inkRgb = [15, 23, 42];
    else if (inkColor === 'navy') inkRgb = [30, 58, 138];
    else if (inkColor === 'blue') inkRgb = [29, 78, 216];

    var total = width * height * 4;
    for (var i = 0; i < total; i += 4) {
      var r = data[i];
      var g = data[i + 1];
      var b = data[i + 2];
      var a = data[i + 3];

      if (a === 0) continue;

      if (enabled) {
        var lum = 0.299 * r + 0.587 * g + 0.114 * b;
        var maxC = Math.max(r, g, b);
        var minC = Math.min(r, g, b);
        var chroma = maxC - minC;
        // Colored ink has higher chroma, so subtract part of chroma from whiteness
        var whiteness = lum - chroma * 0.55;

        if (whiteness >= threshold) {
          data[i + 3] = 0;
          continue;
        } else if (whiteness > threshold - softness) {
          var t = (threshold - whiteness) / softness;
          // Smoothstep for cleaner anti-aliased edges
          var smooth = t * t * (3 - 2 * t);
          data[i + 3] = Math.round(a * smooth);
        }
      }

      if (inkRgb && data[i + 3] > 0) {
        data[i] = inkRgb[0];
        data[i + 1] = inkRgb[1];
        data[i + 2] = inkRgb[2];
      }
    }
    return data;
  }

  /**
   * Compute tight bounding box around non-transparent pixels.
   */
  function findOpaqueBounds(data, width, height, alphaThreshold) {
    var minAlpha = alphaThreshold != null ? alphaThreshold : 8;
    var minX = width;
    var minY = height;
    var maxX = -1;
    var maxY = -1;

    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        var a = data[(y * width + x) * 4 + 3];
        if (a > minAlpha) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < minX || maxY < minY) {
      return { x: 0, y: 0, width: width, height: height, empty: true };
    }

    var pad = 4;
    var cx = Math.max(0, minX - pad);
    var cy = Math.max(0, minY - pad);
    var cw = Math.min(width - cx, maxX - minX + 1 + pad * 2);
    var ch = Math.min(height - cy, maxY - minY + 1 + pad * 2);

    return { x: cx, y: cy, width: cw, height: ch, empty: false };
  }

  /**
   * Convert normalized top-left signature placement [0..1] into PDF bottom-left coordinates.
   */
  function normalizedToPdfCoords(placement, pageWidthPt, pageHeightPt) {
    var xPct = Math.max(0, Math.min(1, Number(placement.xPct || 0)));
    var yPct = Math.max(0, Math.min(1, Number(placement.yPct || 0)));
    var wPct = Math.max(0.01, Math.min(1, Number(placement.wPct || 0.2)));
    var hPct = Math.max(0.01, Math.min(1, Number(placement.hPct || 0.1)));

    var drawW = wPct * pageWidthPt;
    var drawH = hPct * pageHeightPt;
    var drawX = xPct * pageWidthPt;
    var drawY = pageHeightPt - yPct * pageHeightPt - drawH;

    return {
      x: Number(drawX.toFixed(2)),
      y: Number(drawY.toFixed(2)),
      width: Number(drawW.toFixed(2)),
      height: Number(drawH.toFixed(2))
    };
  }

  function ensurePdfJsWorker() {
    if (typeof window !== 'undefined' && window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }

  // ============================================================================
  // CONTROLLER: Sign Document (PDF & DOC/DOCX) with Background Removal
  // ============================================================================
  function initSignDocument() {
    if (typeof jQuery === 'undefined') return function () {};
    var $ = jQuery;

    var docState = {
      kind: null, // 'pdf' | 'docx' | 'doc-binary'
      file: null,
      bytes: null,
      pages: [] // [{ pageNum, stageEl, widthPx, heightPx, pdfWidthPt, pdfHeightPt }]
    };

    var sigState = {
      file: null,
      rawImg: null,
      processedDataUrl: null,
      processedBytes: null,
      width: 0,
      height: 0
    };

    // placements: [{ id, pageNum, xPct, yPct, wPct, hPct }]
    var placements = [];
    var selectedPlacementId = null;
    var nextPlacementId = 1;
    var docRenderJobId = 0;

    function getSigOptions() {
      return {
        enabled: $('#sig-remove-bg').is(':checked'),
        threshold: Number($('#sig-bg-threshold').val() || 210),
        softness: Number($('#sig-bg-softness').val() || 28),
        inkColor: $('#sig-ink-color').val() || 'original',
        autoCrop: $('#sig-auto-crop').is(':checked'),
        opacity: Number($('#sig-opacity').val() || 100) / 100,
        rotation: Number($('#sig-rotation').val() || 0)
      };
    }

    function processSignatureImage() {
      if (!sigState.rawImg) {
        sigState.processedDataUrl = null;
        sigState.processedBytes = null;
        $('#sig-preview-box').hide();
        return;
      }

      var img = sigState.rawImg;
      var maxDim = 900;
      var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      var w = Math.max(1, Math.round(img.width * scale));
      var h = Math.max(1, Math.round(img.height * scale));

      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);

      var opts = getSigOptions();
      var imgData = ctx.getImageData(0, 0, w, h);
      removeSignatureBackground(imgData.data, w, h, opts);
      ctx.putImageData(imgData, 0, 0);

      var finalCanvas = canvas;
      if (opts.autoCrop) {
        var bounds = findOpaqueBounds(imgData.data, w, h, 8);
        if (!bounds.empty) {
          finalCanvas = document.createElement('canvas');
          finalCanvas.width = bounds.width;
          finalCanvas.height = bounds.height;
          var fCtx = finalCanvas.getContext('2d');
          fCtx.drawImage(
            canvas,
            bounds.x,
            bounds.y,
            bounds.width,
            bounds.height,
            0,
            0,
            bounds.width,
            bounds.height
          );
        }
      }

      sigState.width = finalCanvas.width;
      sigState.height = finalCanvas.height;
      sigState.processedDataUrl = finalCanvas.toDataURL('image/png');
      sigState.processedBytes = dataUrlToUint8Array(sigState.processedDataUrl);

      $('#sig-preview-img').attr('src', sigState.processedDataUrl);
      $('#sig-preview-meta').text(
        sigState.width + ' × ' + sigState.height + ' px · Transparent PNG'
      );
      $('#sig-preview-box').show();

      // Auto-place on page 1 if document is loaded and no placements exist yet
      if (docState.pages.length > 0 && placements.length === 0) {
        addSignatureToPage(1);
      } else {
        refreshAllOverlays();
      }
    }

    function addSignatureToPage(pageNum, customXPct, customYPct) {
      if (!sigState.processedDataUrl) {
        $('#output').prepend(
          '<div class="alert" id="sig-warn-msg">Please upload a signature image first.</div>'
        );
        return;
      }
      $('#sig-warn-msg').remove();

      var pageObj = docState.pages[pageNum - 1];
      if (!pageObj) return;

      var aspect = sigState.height > 0 ? sigState.width / sigState.height : 2.5;
      var wPct = 0.24;
      var stageAspect = pageObj.widthPx / Math.max(1, pageObj.heightPx);
      var hPct = (wPct * stageAspect) / Math.max(0.2, aspect);
      hPct = Math.min(0.45, Math.max(0.04, hPct));

      var xPct = customXPct != null ? Math.max(0, Math.min(1 - wPct, customXPct - wPct / 2)) : 0.65;
      var yPct = customYPct != null ? Math.max(0, Math.min(1 - hPct, customYPct - hPct / 2)) : 0.78;

      var id = 'sig-' + nextPlacementId++;
      placements.push({
        id: id,
        pageNum: pageNum,
        xPct: xPct,
        yPct: yPct,
        wPct: wPct,
        hPct: hPct
      });
      selectedPlacementId = id;
      refreshAllOverlays();
      updatePlacementSummary();
    }

    function applySignatureToAllPages() {
      if (!sigState.processedDataUrl || docState.pages.length === 0) return;
      var template = placements.find(function (p) {
        return p.id === selectedPlacementId;
      }) || placements[0];

      var xPct = template ? template.xPct : 0.65;
      var yPct = template ? template.yPct : 0.78;
      var wPct = template ? template.wPct : 0.24;
      var hPct = template ? template.hPct : 0.1;

      placements = [];
      for (var i = 0; i < docState.pages.length; i++) {
        var id = 'sig-' + nextPlacementId++;
        placements.push({
          id: id,
          pageNum: docState.pages[i].pageNum,
          xPct: xPct,
          yPct: yPct,
          wPct: wPct,
          hPct: hPct
        });
        selectedPlacementId = id;
      }
      refreshAllOverlays();
      updatePlacementSummary();
    }

    function updatePlacementSummary() {
      var count = placements.length;
      if (count === 0) {
        $('#sig-placement-summary').text(
          docState.pages.length > 0
            ? 'No signature placed yet. Click "+ Place Signature" on any page.'
            : 'Upload a document and signature image to begin.'
        );
      } else {
        $('#sig-placement-summary').text(
          count + ' signature' + (count > 1 ? 's' : '') + ' placed · Drag to move, corner to resize'
        );
      }
    }

    function attachOverlayEvents($overlay, placement, stageEl) {
      var opts = getSigOptions();
      $overlay.css({
        left: (placement.xPct * 100).toFixed(3) + '%',
        top: (placement.yPct * 100).toFixed(3) + '%',
        width: (placement.wPct * 100).toFixed(3) + '%',
        height: (placement.hPct * 100).toFixed(3) + '%',
        opacity: opts.opacity,
        transform: opts.rotation ? 'rotate(' + opts.rotation + 'deg)' : 'none'
      });

      $overlay.find('.sig-remove-btn').on('pointerdown mousedown click', function (e) {
        e.stopPropagation();
        e.preventDefault();
        if (e.type === 'click') {
          placements = placements.filter(function (p) {
            return p.id !== placement.id;
          });
          if (selectedPlacementId === placement.id) {
            selectedPlacementId = placements.length ? placements[0].id : null;
          }
          refreshAllOverlays();
          updatePlacementSummary();
        }
      });

      // Drag to move (use native listeners so jQuery 1.10 doesn't strip clientX/Y from PointerEvent)
      var overlayEl = $overlay[0];
      var resizeEl = $overlay.find('.sig-resize-handle')[0];

      function getClientXY(ev) {
        var src = ev.originalEvent || ev;
        if (src.touches && src.touches.length) {
          return { x: src.touches[0].clientX, y: src.touches[0].clientY };
        }
        return { x: src.clientX, y: src.clientY };
      }

      overlayEl.addEventListener('pointerdown', function (e) {
        if (
          e.target === resizeEl ||
          (e.target && e.target.classList && e.target.classList.contains('sig-remove-btn'))
        ) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        selectedPlacementId = placement.id;
        $('.sig-overlay').removeClass('is-selected');
        $overlay.addClass('is-selected');

        var rect = stageEl.getBoundingClientRect();
        var startPos = getClientXY(e);
        var origXPct = placement.xPct;
        var origYPct = placement.yPct;

        function onMove(ev) {
          var pos = getClientXY(ev);
          var dx = (pos.x - startPos.x) / Math.max(1, rect.width);
          var dy = (pos.y - startPos.y) / Math.max(1, rect.height);
          placement.xPct = Math.max(0, Math.min(1 - placement.wPct, origXPct + dx));
          placement.yPct = Math.max(0, Math.min(1 - placement.hPct, origYPct + dy));
          overlayEl.style.left = (placement.xPct * 100).toFixed(3) + '%';
          overlayEl.style.top = (placement.yPct * 100).toFixed(3) + '%';
        }

        function onUp() {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
        }

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      // Corner resize handle (aspect-ratio locked)
      if (resizeEl) {
        resizeEl.addEventListener('pointerdown', function (e) {
          e.preventDefault();
          e.stopPropagation();
          selectedPlacementId = placement.id;

          var rect = stageEl.getBoundingClientRect();
          var startPos = getClientXY(e);
          var origWPct = placement.wPct;
          var origHPct = placement.hPct;
          var aspect = origWPct / Math.max(0.001, origHPct);

          function onResize(ev) {
            var pos = getClientXY(ev);
            var dx = (pos.x - startPos.x) / Math.max(1, rect.width);
            var newWPct = Math.max(0.05, Math.min(1 - placement.xPct, origWPct + dx));
            var newHPct = newWPct / aspect;
            if (placement.yPct + newHPct > 1) {
              newHPct = 1 - placement.yPct;
              newWPct = newHPct * aspect;
            }
            placement.wPct = newWPct;
            placement.hPct = newHPct;
            overlayEl.style.width = (placement.wPct * 100).toFixed(3) + '%';
            overlayEl.style.height = (placement.hPct * 100).toFixed(3) + '%';
          }

          function onUp() {
            window.removeEventListener('pointermove', onResize);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
          }

          window.addEventListener('pointermove', onResize);
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onUp);
        });
      }
    }

    function refreshAllOverlays() {
      var opts = getSigOptions();
      for (var i = 0; i < docState.pages.length; i++) {
        var page = docState.pages[i];
        var $stage = $(page.stageEl);
        $stage.find('.sig-overlay').remove();

        var pagePlacements = placements.filter(function (p) {
          return p.pageNum === page.pageNum;
        });

        for (var j = 0; j < pagePlacements.length; j++) {
          var p = pagePlacements[j];
          var $ov = $(
            '<div class="sig-overlay' +
              (p.id === selectedPlacementId ? ' is-selected' : '') +
              '" data-sig-id="' +
              escapeHtml(p.id) +
              '">' +
              '<img src="' +
              sigState.processedDataUrl +
              '" alt="Signature" draggable="false">' +
              '<button type="button" class="sig-remove-btn" title="Remove signature">×</button>' +
              '<div class="sig-resize-handle" title="Drag to resize"></div>' +
              '</div>'
          );
          $ov.css({
            opacity: opts.opacity,
            transform: opts.rotation ? 'rotate(' + opts.rotation + 'deg)' : 'none'
          });
          $stage.append($ov);
          attachOverlayEvents($ov, p, page.stageEl);
        }
      }
    }

    function renderPdfDocument(bytes) {
      if (typeof window.pdfjsLib === 'undefined') {
        $('#output').html(
          '<div class="alert"><strong class="text-error">PDF.js is still loading.</strong> Please wait a moment and try again.</div>'
        );
        return;
      }
      ensurePdfJsWorker();
      var jobId = ++docRenderJobId;
      var $out = $('#output');
      $out.html(
        '<div class="pdf-status-bar"><div class="pdf-status-header"><span class="pdf-status-text">Rendering PDF pages...</span></div></div>'
      );

      var dataCopy = bytes.slice(0);
      window.pdfjsLib
        .getDocument({ data: dataCopy })
        .promise.then(function (pdfDoc) {
          if (jobId !== docRenderJobId) return;
          docState.pages = [];
          $out.empty();

          var $statusBar = $(
            '<div class="pdf-status-bar"><div class="pdf-status-header">' +
              '<div class="pdf-status-text" id="sig-placement-summary">PDF loaded (' +
              pdfDoc.numPages +
              ' page' +
              (pdfDoc.numPages > 1 ? 's' : '') +
              ')</div>' +
              '<button type="button" class="btn btn-execute btn-sm" id="btn-export-signed">Download Signed PDF</button>' +
              '</div></div>'
          );
          $out.append($statusBar);

          var $list = $('<div class="pdf-output-list sig-pages-list"></div>');
          $out.append($list);

          var chain = Promise.resolve();
          var renderOne = function (pageNum) {
            chain = chain.then(function () {
              if (jobId !== docRenderJobId) return;
              return pdfDoc.getPage(pageNum).then(function (page) {
                if (jobId !== docRenderJobId) return;
                var origVp = page.getViewport({ scale: 1 });
                var renderScale = Math.min(2, Math.max(1.2, 820 / origVp.width));
                var vp = page.getViewport({ scale: renderScale });

                var canvas = document.createElement('canvas');
                canvas.width = Math.round(vp.width);
                canvas.height = Math.round(vp.height);
                canvas.className = 'sig-page-canvas';

                var ctx = canvas.getContext('2d');
                return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                  if (jobId !== docRenderJobId) return;
                  var $card = $(
                    '<div class="pdf-page-card">' +
                      '<div class="pdf-page-card-header">' +
                      '<span>Page ' +
                      pageNum +
                      ' of ' +
                      pdfDoc.numPages +
                      '</span>' +
                      '<button type="button" class="btn btn-secondary btn-sm sig-add-page-btn" data-page="' +
                      pageNum +
                      '">+ Place Signature</button>' +
                      '</div>' +
                      '<div class="pdf-page-preview-wrap sig-page-wrap"></div>' +
                      '</div>'
                  );
                  var stageEl = document.createElement('div');
                  stageEl.className = 'sig-page-stage';
                  stageEl.appendChild(canvas);
                  $card.find('.sig-page-wrap').append(stageEl);
                  $list.append($card);

                  docState.pages.push({
                    pageNum: pageNum,
                    stageEl: stageEl,
                    widthPx: canvas.width,
                    heightPx: canvas.height,
                    pdfWidthPt: origVp.width,
                    pdfHeightPt: origVp.height
                  });
                });
              });
            });
          };

          for (var p = 1; p <= pdfDoc.numPages; p++) {
            renderOne(p);
          }

          return chain.then(function () {
            if (jobId !== docRenderJobId) return;
            if (sigState.processedDataUrl && placements.length === 0) {
              addSignatureToPage(1);
            } else {
              refreshAllOverlays();
              updatePlacementSummary();
            }
          });
        })
        .catch(function (err) {
          if (jobId !== docRenderJobId) return;
          $out.html(
            '<div class="alert"><strong class="text-error">Failed to open PDF:</strong> ' +
              escapeHtml(err && err.message ? err.message : 'Invalid PDF file') +
              '</div>'
          );
        });
    }

    function renderDocxDocument(bytes) {
      if (typeof window.docx === 'undefined' || typeof window.docx.renderAsync !== 'function') {
        $('#output').html(
          '<div class="alert"><strong class="text-error">DOCX renderer is still loading.</strong> Please wait a moment and try again.</div>'
        );
        return;
      }

      var $out = $('#output');
      $out.html(
        '<div class="pdf-status-bar"><div class="pdf-status-header"><span class="pdf-status-text">Rendering DOCX pages...</span></div></div>'
      );

      var tempHost = document.createElement('div');
      tempHost.className = 'sig-docx-temp-host';
      var ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

      window.docx
        .renderAsync(ab, tempHost, null, {
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          breakPages: true
        })
        .then(function () {
          var sections = tempHost.querySelectorAll('section.docx');
          if (!sections || sections.length === 0) {
            sections = [tempHost];
          }

          docState.pages = [];
          $out.empty();

          var $statusBar = $(
            '<div class="pdf-status-bar"><div class="pdf-status-header">' +
              '<div class="pdf-status-text" id="sig-placement-summary">DOCX loaded (' +
              sections.length +
              ' page' +
              (sections.length > 1 ? 's' : '') +
              ')</div>' +
              '<button type="button" class="btn btn-execute btn-sm" id="btn-export-signed">Download Signed PDF</button>' +
              '</div></div>'
          );
          $out.append($statusBar);

          var $list = $('<div class="pdf-output-list sig-pages-list"></div>');
          $out.append($list);

          for (var i = 0; i < sections.length; i++) {
            var pageNum = i + 1;
            var sec = sections[i];
            sec.style.margin = '0';
            sec.style.boxShadow = 'none';

            var $card = $(
              '<div class="pdf-page-card">' +
                '<div class="pdf-page-card-header">' +
                '<span>Page ' +
                pageNum +
                ' of ' +
                sections.length +
                '</span>' +
                '<button type="button" class="btn btn-secondary btn-sm sig-add-page-btn" data-page="' +
                pageNum +
                '">+ Place Signature</button>' +
                '</div>' +
                '<div class="pdf-page-preview-wrap sig-page-wrap"></div>' +
                '</div>'
            );

            var stageEl = document.createElement('div');
            stageEl.className = 'sig-page-stage sig-docx-stage';
            stageEl.appendChild(sec);
            $card.find('.sig-page-wrap').append(stageEl);
            $list.append($card);

            docState.pages.push({
              pageNum: pageNum,
              stageEl: stageEl,
              widthPx: stageEl.offsetWidth || 794,
              heightPx: stageEl.offsetHeight || 1123
            });
          }

          if (sigState.processedDataUrl && placements.length === 0) {
            addSignatureToPage(1);
          } else {
            refreshAllOverlays();
            updatePlacementSummary();
          }
        })
        .catch(function (err) {
          $out.html(
            '<div class="alert"><strong class="text-error">Failed to render DOCX:</strong> ' +
              escapeHtml(err && err.message ? err.message : 'Invalid DOCX file') +
              '</div>'
          );
        });
    }

    function renderLegacyDocDocument(bytes) {
      var paragraphs = extractTextFromLegacyDoc(bytes);
      var $out = $('#output');
      docState.pages = [];
      $out.empty();

      var $statusBar = $(
        '<div class="pdf-status-bar"><div class="pdf-status-header">' +
          '<div class="pdf-status-text" id="sig-placement-summary">Legacy .doc loaded (simplified text layout)</div>' +
          '<button type="button" class="btn btn-execute btn-sm" id="btn-export-signed">Download Signed PDF</button>' +
          '</div></div>'
      );
      $out.append($statusBar);
      $out.append(
        '<div class="alert">Legacy binary <code>.doc</code> format detected. Displayed with simplified text layout — for exact formatting, save as <code>.docx</code> or <code>.pdf</code>.</div>'
      );

      var $list = $('<div class="pdf-output-list sig-pages-list"></div>');
      $out.append($list);

      var $card = $(
        '<div class="pdf-page-card">' +
          '<div class="pdf-page-card-header">' +
          '<span>Page 1</span>' +
          '<button type="button" class="btn btn-secondary btn-sm sig-add-page-btn" data-page="1">+ Place Signature</button>' +
          '</div>' +
          '<div class="pdf-page-preview-wrap sig-page-wrap"></div>' +
          '</div>'
      );

      var stageEl = document.createElement('div');
      stageEl.className = 'sig-page-stage sig-legacy-doc-stage';
      var contentHtml = '';
      if (paragraphs.length === 0) {
        contentHtml = '<p><em>(No extractable plain text found in this binary .doc file.)</em></p>';
      } else {
        for (var i = 0; i < paragraphs.length; i++) {
          contentHtml += '<p>' + escapeHtml(paragraphs[i]) + '</p>';
        }
      }
      stageEl.innerHTML = '<div class="sig-legacy-doc-body">' + contentHtml + '</div>';
      $card.find('.sig-page-wrap').append(stageEl);
      $list.append($card);

      docState.pages.push({
        pageNum: 1,
        stageEl: stageEl,
        widthPx: stageEl.offsetWidth || 794,
        heightPx: stageEl.offsetHeight || 1123
      });

      if (sigState.processedDataUrl && placements.length === 0) {
        addSignatureToPage(1);
      } else {
        refreshAllOverlays();
        updatePlacementSummary();
      }
    }

    function exportSignedPdf() {
      if (!docState.file || docState.pages.length === 0) {
        $('#output').html('<div class="alert">Please upload a PDF, DOC, or DOCX file first.</div>');
        return;
      }
      if (placements.length === 0) {
        $('#sig-warn-msg').remove();
        $('#output').prepend(
          '<div class="alert" id="sig-warn-msg">Please place at least one signature on the document before exporting.</div>'
        );
        return;
      }
      if (typeof window.PDFLib === 'undefined') {
        $('#output').prepend(
          '<div class="alert"><strong class="text-error">PDF-Lib is still loading.</strong> Please wait a moment and try again.</div>'
        );
        return;
      }

      var opts = getSigOptions();
      var baseName = docState.file.name.replace(/\.[^.]+$/, '');
      var outName = baseName + '-signed.pdf';
      var $btn = $('#btn-export-signed, .btn-execute');
      $btn.prop('disabled', true);

      if (docState.kind === 'pdf') {
        window.PDFLib.PDFDocument.load(docState.bytes, { ignoreEncryption: true })
          .then(function (pdfDoc) {
            return pdfDoc.embedPng(sigState.processedBytes).then(function (pngImage) {
              var pdfPages = pdfDoc.getPages();
              for (var i = 0; i < placements.length; i++) {
                var p = placements[i];
                var targetPage = pdfPages[p.pageNum - 1];
                if (!targetPage) continue;
                var size = targetPage.getSize();
                var coords = normalizedToPdfCoords(p, size.width, size.height);
                targetPage.drawImage(pngImage, {
                  x: coords.x,
                  y: coords.y,
                  width: coords.width,
                  height: coords.height,
                  opacity: opts.opacity,
                  rotate: opts.rotation ? window.PDFLib.degrees(-opts.rotation) : undefined
                });
              }
              return pdfDoc.save();
            });
          })
          .then(function (outBytes) {
            triggerDownload(outBytes, outName);
          })
          .catch(function (err) {
            $('#output').prepend(
              '<div class="alert"><strong class="text-error">Export failed:</strong> ' +
                escapeHtml(err && err.message ? err.message : 'Unable to export PDF') +
                '</div>'
            );
          })
          .finally(function () {
            $btn.prop('disabled', false);
          });
        return;
      }

      // DOCX / DOC -> render each page stage with html2canvas and build PDF via pdf-lib
      if (typeof window.html2canvas === 'undefined') {
        $btn.prop('disabled', false);
        $('#output').prepend(
          '<div class="alert"><strong class="text-error">html2canvas is still loading.</strong> Please wait a moment and try again.</div>'
        );
        return;
      }

      $('.sig-overlay').addClass('is-exporting');
      window.PDFLib.PDFDocument.create()
        .then(function (pdfDoc) {
          var chain = Promise.resolve();
          docState.pages.forEach(function (pageObj) {
            chain = chain.then(function () {
              return window
                .html2canvas(pageObj.stageEl, {
                  scale: 2,
                  useCORS: true,
                  backgroundColor: '#ffffff'
                })
                .then(function (canvas) {
                  var pngBytes = dataUrlToUint8Array(canvas.toDataURL('image/png'));
                  return pdfDoc.embedPng(pngBytes).then(function (embedded) {
                    var pageW = 595.28;
                    var pageH = pageW * (canvas.height / Math.max(1, canvas.width));
                    var pdfPage = pdfDoc.addPage([pageW, pageH]);
                    pdfPage.drawImage(embedded, {
                      x: 0,
                      y: 0,
                      width: pageW,
                      height: pageH
                    });
                  });
                });
            });
          });
          return chain.then(function () {
            return pdfDoc.save();
          });
        })
        .then(function (outBytes) {
          triggerDownload(outBytes, outName);
        })
        .catch(function (err) {
          $('#output').prepend(
            '<div class="alert"><strong class="text-error">Export failed:</strong> ' +
              escapeHtml(err && err.message ? err.message : 'Unable to export PDF') +
              '</div>'
          );
        })
        .finally(function () {
          $('.sig-overlay').removeClass('is-exporting');
          $btn.prop('disabled', false);
        });
    }

    function triggerDownload(bytes, filename) {
      if (window.ot && ot.setBlobDownload) {
        ot.setBlobDownload({ filename: filename, content: bytes, type: 'application/pdf' });
      }
      var blob = new Blob([bytes], { type: 'application/pdf' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1500);
    }

    function handleDocumentFile(file) {
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (e) {
        var bytes = new Uint8Array(e.target.result);
        var kind = detectDocumentType(file.name, bytes);
        if (kind === 'unknown') {
          $('#output').html(
            '<div class="alert"><strong class="text-error">Unsupported file type.</strong> Please upload a PDF (.pdf) or Word (.docx / .doc) file.</div>'
          );
          return;
        }
        docState.file = file;
        docState.bytes = bytes;
        docState.kind = kind;
        placements = [];
        selectedPlacementId = null;

        $('#doc-file-info').text(file.name + ' (' + formatBytes(file.size) + ')');
        if (kind === 'pdf') renderPdfDocument(bytes);
        else if (kind === 'docx') renderDocxDocument(bytes);
        else renderLegacyDocDocument(bytes);
      };
      reader.readAsArrayBuffer(file);
    }

    function handleSignatureFile(file) {
      if (!file) return;
      if (!/^image\//i.test(file.type) && !/\.(png|jpe?g|webp|gif|bmp|svg)$/i.test(file.name)) {
        $('#output').prepend(
          '<div class="alert"><strong class="text-error">Invalid signature file.</strong> Please upload an image (PNG, JPG, WebP).</div>'
        );
        return;
      }
      var reader = new FileReader();
      reader.onload = function (e) {
        var img = new Image();
        img.onload = function () {
          sigState.file = file;
          sigState.rawImg = img;
          $('#sig-file-info').text(file.name + ' (' + img.width + ' × ' + img.height + ' px)');
          processSignatureImage();
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    }

    function bindDropzone(zoneSelector, inputSelector, onFile) {
      var $zone = $(zoneSelector);
      var $input = $(inputSelector);

      $input.on('change', function () {
        if (this.files && this.files[0]) {
          onFile(this.files[0]);
        }
        this.value = '';
      });

      $zone
        .on('dragover dragenter', function (e) {
          e.preventDefault();
          e.stopPropagation();
          $zone.addClass('hover');
        })
        .on('dragleave dragend drop', function (e) {
          e.preventDefault();
          e.stopPropagation();
          $zone.removeClass('hover');
        })
        .on('drop', function (e) {
          var files =
            e.originalEvent && e.originalEvent.dataTransfer && e.originalEvent.dataTransfer.files;
          if (files && files[0]) {
            onFile(files[0]);
          }
        });
    }

    bindDropzone('#doc-dropzone', '#doc-file-input', handleDocumentFile);
    bindDropzone('#sig-dropzone', '#sig-file-input', handleSignatureFile);

    // Settings listeners
    $('#sig-remove-bg, #sig-auto-crop, #sig-ink-color').on('change', processSignatureImage);
    $('#sig-bg-threshold').on('input change', function () {
      $('#sig-bg-threshold-val').text($(this).val());
      processSignatureImage();
    });
    $('#sig-bg-softness').on('input change', function () {
      $('#sig-bg-softness-val').text($(this).val());
      processSignatureImage();
    });
    $('#sig-opacity').on('input change', function () {
      $('#sig-opacity-val').text($(this).val() + '%');
      refreshAllOverlays();
    });
    $('#sig-rotation').on('input change', function () {
      $('#sig-rotation-val').text($(this).val() + '°');
      refreshAllOverlays();
    });

    $('#btn-place-sig-now').on('click', function () {
      if (docState.pages.length === 0) {
        $('#output').html('<div class="alert">Please upload a PDF or DOC/DOCX document first.</div>');
        return;
      }
      addSignatureToPage(1);
    });

    $('#btn-apply-all-pages').on('click', applySignatureToAllPages);
    $('#btn-clear-sigs').on('click', function () {
      placements = [];
      selectedPlacementId = null;
      refreshAllOverlays();
      updatePlacementSummary();
    });

    $(document).on('click', '.sig-add-page-btn', function () {
      var pageNum = Number($(this).data('page') || 1);
      addSignatureToPage(pageNum);
    });

    $(document).on('click', '#btn-export-signed, .btn-execute', exportSignedPdf);

    $('#output').html(
      '<div class="alert">Upload a <strong>PDF</strong> or <strong>DOC/DOCX</strong> document and a <strong>Signature Image</strong> on the left. Background removal runs automatically so you can drag &amp; resize your signature directly onto the document.</div>'
    );

    return function () {
      exportSignedPdf();
    };
  }

  var api = {
    detectDocumentType: detectDocumentType,
    extractTextFromLegacyDoc: extractTextFromLegacyDoc,
    removeSignatureBackground: removeSignatureBackground,
    findOpaqueBounds: findOpaqueBounds,
    normalizedToPdfCoords: normalizedToPdfCoords,
    initSignDocument: initSignDocument
  };

  if (typeof window !== 'undefined') {
    window.pdfSign = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
