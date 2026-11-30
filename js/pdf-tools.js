(function (root) {
  'use strict';

  var PAGE_SIZES_PT = {
    a4: { width: 595.28, height: 841.89 },
    letter: { width: 612, height: 792 },
    legal: { width: 612, height: 1008 }
  };

  var MM_TO_PT = 72 / 25.4;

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

  function stringToAsciiBytes(str) {
    var bytes = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) {
      bytes[i] = str.charCodeAt(i) & 0xff;
    }
    return bytes;
  }

  function concatUint8Arrays(arrays) {
    var totalLen = 0;
    for (var i = 0; i < arrays.length; i++) {
      totalLen += arrays[i].length;
    }
    var out = new Uint8Array(totalLen);
    var offset = 0;
    for (var j = 0; j < arrays.length; j++) {
      out.set(arrays[j], offset);
      offset += arrays[j].length;
    }
    return out;
  }

  function computePageLayout(imgWidth, imgHeight, options) {
    var opts = options || {};
    var pageSize = String(opts.pageSize || 'a4').toLowerCase();
    var orientation = String(opts.orientation || 'auto').toLowerCase();
    var marginMm = Number(opts.marginMm != null ? opts.marginMm : 10);
    var fitMode = String(opts.fitMode || 'contain').toLowerCase();

    var iw = Math.max(1, Number(imgWidth) || 1);
    var ih = Math.max(1, Number(imgHeight) || 1);
    var marginPt = Math.max(0, marginMm * MM_TO_PT);

    if (pageSize === 'fit' || !PAGE_SIZES_PT[pageSize]) {
      var fitW = iw * 0.75 + marginPt * 2;
      var fitH = ih * 0.75 + marginPt * 2;
      return {
        pageWidthPt: Number(fitW.toFixed(2)),
        pageHeightPt: Number(fitH.toFixed(2)),
        drawX: Number(marginPt.toFixed(2)),
        drawY: Number(marginPt.toFixed(2)),
        drawW: Number((iw * 0.75).toFixed(2)),
        drawH: Number((ih * 0.75).toFixed(2))
      };
    }

    var base = PAGE_SIZES_PT[pageSize];
    var isLandscape = orientation === 'landscape' || (orientation === 'auto' && iw > ih);
    var pageW = isLandscape ? Math.max(base.width, base.height) : Math.min(base.width, base.height);
    var pageH = isLandscape ? Math.min(base.width, base.height) : Math.max(base.width, base.height);

    var availW = Math.max(10, pageW - marginPt * 2);
    var availH = Math.max(10, pageH - marginPt * 2);

    var drawW = availW;
    var drawH = availH;

    if (fitMode === 'stretch') {
      drawW = availW;
      drawH = availH;
    } else if (fitMode === 'cover') {
      var scaleCover = Math.max(availW / iw, availH / ih);
      drawW = iw * scaleCover;
      drawH = ih * scaleCover;
    } else {
      var scaleContain = Math.min(availW / iw, availH / ih);
      drawW = iw * scaleContain;
      drawH = ih * scaleContain;
    }

    var drawX = (pageW - drawW) / 2;
    var drawY = (pageH - drawH) / 2;

    return {
      pageWidthPt: Number(pageW.toFixed(2)),
      pageHeightPt: Number(pageH.toFixed(2)),
      drawX: Number(drawX.toFixed(2)),
      drawY: Number(drawY.toFixed(2)),
      drawW: Number(drawW.toFixed(2)),
      drawH: Number(drawH.toFixed(2))
    };
  }

  function buildPdfFromJpegs(pages) {
    if (!Array.isArray(pages) || pages.length === 0) {
      throw new Error('At least one page is required to build a PDF.');
    }

    var chunks = [];
    var byteLength = 0;
    var offsets = [0];

    function pushStr(str) {
      var b = stringToAsciiBytes(str);
      chunks.push(b);
      byteLength += b.length;
    }

    function pushBytes(b) {
      chunks.push(b);
      byteLength += b.length;
    }

    // PDF Header with binary comment
    pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xff, 0xff, 0xff, 0xff, 0x0a]));

    // Object 1: Catalog
    offsets[1] = byteLength;
    pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

    // Object 2: Pages root
    var kidsRefs = [];
    for (var i = 0; i < pages.length; i++) {
      var pageObjId = 3 + i * 3;
      kidsRefs.push(pageObjId + ' 0 R');
    }
    offsets[2] = byteLength;
    pushStr('2 0 obj\n<< /Type /Pages /Kids [ ' + kidsRefs.join(' ') + ' ] /Count ' + pages.length + ' >>\nendobj\n');

    for (var p = 0; p < pages.length; p++) {
      var pg = pages[p];
      var jpegBytes = pg.jpegBytes instanceof Uint8Array ? pg.jpegBytes : new Uint8Array(pg.jpegBytes);
      var widthPx = Math.max(1, Math.round(Number(pg.widthPx) || 1));
      var heightPx = Math.max(1, Math.round(Number(pg.heightPx) || 1));
      var pageW = Number(pg.pageWidthPt || 595.28).toFixed(2);
      var pageH = Number(pg.pageHeightPt || 841.89).toFixed(2);
      var drawX = Number(pg.drawX != null ? pg.drawX : 0).toFixed(2);
      var drawY = Number(pg.drawY != null ? pg.drawY : 0).toFixed(2);
      var drawW = Number(pg.drawW != null ? pg.drawW : pageW).toFixed(2);
      var drawH = Number(pg.drawH != null ? pg.drawH : pageH).toFixed(2);

      var pObjId = 3 + p * 3;
      var cObjId = pObjId + 1;
      var iObjId = pObjId + 2;
      var imgName = '/Im' + (p + 1);

      // Page Object
      offsets[pObjId] = byteLength;
      pushStr(
        pObjId + ' 0 obj\n' +
        '<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ' + pageW + ' ' + pageH + ' ] ' +
        '/Resources << /XObject << ' + imgName + ' ' + iObjId + ' 0 R >> >> ' +
        '/Contents ' + cObjId + ' 0 R >>\n' +
        'endobj\n'
      );

      // Content Stream Object
      var contentStream = 'q\n' + drawW + ' 0 0 ' + drawH + ' ' + drawX + ' ' + drawY + ' cm\n' + imgName + ' Do\nQ\n';
      var contentBytes = stringToAsciiBytes(contentStream);
      offsets[cObjId] = byteLength;
      pushStr(cObjId + ' 0 obj\n<< /Length ' + contentBytes.length + ' >>\nstream\n');
      pushBytes(contentBytes);
      pushStr('\nendstream\nendobj\n');

      // Image XObject
      offsets[iObjId] = byteLength;
      pushStr(
        iObjId + ' 0 obj\n' +
        '<< /Type /XObject /Subtype /Image /Width ' + widthPx + ' /Height ' + heightPx + ' ' +
        '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + jpegBytes.length + ' >>\n' +
        'stream\n'
      );
      pushBytes(jpegBytes);
      pushStr('\nendstream\nendobj\n');
    }

    var totalObjects = 2 + pages.length * 3;
    var xrefOffset = byteLength;
    pushStr('xref\n0 ' + (totalObjects + 1) + '\n');
    pushStr('0000000000 65535 f \n');
    for (var objIdx = 1; objIdx <= totalObjects; objIdx++) {
      var offStr = String(offsets[objIdx]).padStart(10, '0');
      pushStr(offStr + ' 00000 n \n');
    }
    pushStr(
      'trailer\n<< /Size ' + (totalObjects + 1) + ' /Root 1 0 R >>\n' +
      'startxref\n' + xrefOffset + '\n%%EOF\n'
    );

    return concatUint8Arrays(chunks);
  }

  // CRC32 Table for ZIP Store builder
  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function writeUint16LE(buf, offset, val) {
    buf[offset] = val & 0xff;
    buf[offset + 1] = (val >>> 8) & 0xff;
  }

  function writeUint32LE(buf, offset, val) {
    buf[offset] = val & 0xff;
    buf[offset + 1] = (val >>> 8) & 0xff;
    buf[offset + 2] = (val >>> 16) & 0xff;
    buf[offset + 3] = (val >>> 24) & 0xff;
  }

  function buildZip(entries) {
    var localParts = [];
    var centralParts = [];
    var offset = 0;

    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      var nameBytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(entry.name)
        : stringToAsciiBytes(entry.name);
      var dataBytes = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
      var crc = crc32(dataBytes);

      var localHeader = new Uint8Array(30 + nameBytes.length);
      writeUint32LE(localHeader, 0, 0x04034b50); // Local file header signature
      writeUint16LE(localHeader, 4, 20);         // Version needed
      writeUint16LE(localHeader, 6, 0x0800);     // UTF-8 flag
      writeUint16LE(localHeader, 8, 0);          // Store method (0)
      writeUint16LE(localHeader, 10, 0);         // Mod time
      writeUint16LE(localHeader, 12, 0x21);      // Mod date
      writeUint32LE(localHeader, 14, crc);
      writeUint32LE(localHeader, 18, dataBytes.length);
      writeUint32LE(localHeader, 22, dataBytes.length);
      writeUint16LE(localHeader, 26, nameBytes.length);
      writeUint16LE(localHeader, 28, 0);
      localHeader.set(nameBytes, 30);

      localParts.push(localHeader, dataBytes);

      var centralHeader = new Uint8Array(46 + nameBytes.length);
      writeUint32LE(centralHeader, 0, 0x02014b50); // Central directory signature
      writeUint16LE(centralHeader, 4, 20);
      writeUint16LE(centralHeader, 6, 20);
      writeUint16LE(centralHeader, 8, 0x0800);
      writeUint16LE(centralHeader, 10, 0);
      writeUint16LE(centralHeader, 12, 0);
      writeUint16LE(centralHeader, 14, 0x21);
      writeUint32LE(centralHeader, 16, crc);
      writeUint32LE(centralHeader, 20, dataBytes.length);
      writeUint32LE(centralHeader, 24, dataBytes.length);
      writeUint16LE(centralHeader, 28, nameBytes.length);
      writeUint16LE(centralHeader, 30, 0);
      writeUint16LE(centralHeader, 32, 0);
      writeUint16LE(centralHeader, 34, 0);
      writeUint16LE(centralHeader, 36, 0);
      writeUint32LE(centralHeader, 38, 0);
      writeUint32LE(centralHeader, 42, offset);
      centralHeader.set(nameBytes, 46);

      centralParts.push(centralHeader);
      offset += localHeader.length + dataBytes.length;
    }

    var centralDirBytes = concatUint8Arrays(centralParts);
    var eocd = new Uint8Array(22);
    writeUint32LE(eocd, 0, 0x06054b50); // EOCD signature
    writeUint16LE(eocd, 4, 0);
    writeUint16LE(eocd, 6, 0);
    writeUint16LE(eocd, 8, entries.length);
    writeUint16LE(eocd, 10, entries.length);
    writeUint32LE(eocd, 12, centralDirBytes.length);
    writeUint32LE(eocd, 16, offset);
    writeUint16LE(eocd, 20, 0);

    return concatUint8Arrays(localParts.concat([centralDirBytes, eocd]));
  }

  function parsePageRange(rangeStr, totalPages) {
    var max = Math.max(0, Math.floor(Number(totalPages) || 0));
    if (max === 0) return [];
    var raw = String(rangeStr == null ? '' : rangeStr).trim();
    if (!raw || raw.toLowerCase() === 'all') {
      var all = [];
      for (var i = 1; i <= max; i++) all.push(i);
      return all;
    }
    var seen = Object.create(null);
    var result = [];
    var parts = raw.split(',');
    for (var p = 0; p < parts.length; p++) {
      var seg = parts[p].trim();
      if (!seg) continue;
      var dashIdx = seg.indexOf('-');
      if (dashIdx === -1) {
        var num = parseInt(seg, 10);
        if (!isNaN(num) && num >= 1 && num <= max && !seen[num]) {
          seen[num] = true;
          result.push(num);
        }
      } else {
        var start = parseInt(seg.slice(0, dashIdx).trim(), 10);
        var end = parseInt(seg.slice(dashIdx + 1).trim(), 10);
        if (!isNaN(start) && !isNaN(end)) {
          var lo = Math.max(1, Math.min(start, end));
          var hi = Math.min(max, Math.max(start, end));
          for (var n = lo; n <= hi; n++) {
            if (!seen[n]) {
              seen[n] = true;
              result.push(n);
            }
          }
        }
      }
    }
    return result.sort(function (a, b) { return a - b; });
  }

  function drawWatermark(ctx, width, height, options, logoImg) {
    var opts = options || {};
    var type = String(opts.type || 'text').toLowerCase();
    var placement = String(opts.placement || 'tiled').toLowerCase();
    var opacity = Math.min(1, Math.max(0.02, Number(opts.opacity != null ? opts.opacity : 25) / 100));
    var rotationDeg = Number(opts.rotation != null ? opts.rotation : -35);
    var rotationRad = (rotationDeg * Math.PI) / 180;
    var tileSpacing = String(opts.tileSpacing || 'normal').toLowerCase();

    var text = String(opts.text != null ? opts.text : 'CONFIDENTIAL');
    var color = String(opts.color || '#ef4444');
    var baseFontSize = Math.max(8, Number(opts.fontSize) || 40);
    // Scale font size relative to document size (reference width 1000px)
    var refDim = Math.max(400, Math.min(width, height));
    var scaledFontPx = Math.round((baseFontSize / 600) * refDim);

    ctx.save();
    ctx.globalAlpha = opacity;

    var itemW = 100;
    var itemH = 40;

    if (type === 'image' && logoImg && logoImg.width > 0 && logoImg.height > 0) {
      var scalePct = Math.min(90, Math.max(5, Number(opts.logoScale) || 25)) / 100;
      itemW = width * scalePct;
      itemH = (logoImg.height / logoImg.width) * itemW;
    } else if (type === 'text') {
      if (!text.trim()) {
        ctx.restore();
        return;
      }
      ctx.font = '700 ' + scaledFontPx + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var metrics = ctx.measureText(text);
      itemW = Math.max(40, metrics.width);
      itemH = scaledFontPx * 1.3;
    } else {
      ctx.restore();
      return;
    }

    function drawSingleAt(cx, cy) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rotationRad);
      if (type === 'image' && logoImg) {
        ctx.drawImage(logoImg, -itemW / 2, -itemH / 2, itemW, itemH);
      } else {
        ctx.fillText(text, 0, 0);
      }
      ctx.restore();
    }

    var padX = Math.max(24, width * 0.05) + itemW / 2;
    var padY = Math.max(24, height * 0.05) + itemH / 2;

    if (placement === 'center') {
      drawSingleAt(width / 2, height / 2);
    } else if (placement === 'top-left') {
      drawSingleAt(padX, padY);
    } else if (placement === 'top-right') {
      drawSingleAt(width - padX, padY);
    } else if (placement === 'bottom-left') {
      drawSingleAt(padX, height - padY);
    } else if (placement === 'bottom-right') {
      drawSingleAt(width - padX, height - padY);
    } else {
      // Tiled / Repeat Grid
      var mult = tileSpacing === 'compact' ? 1.45 : (tileSpacing === 'wide' ? 2.6 : 1.9);
      var stepX = Math.max(100, itemW * mult);
      var stepY = Math.max(80, Math.max(itemH * 2.5, itemW * 0.65 * mult));
      var diag = Math.sqrt(width * width + height * height);

      for (var y = -diag * 0.25; y <= height + diag * 0.25; y += stepY) {
        var rowOffset = (Math.round(y / stepY) % 2 === 0) ? 0 : stepX / 2;
        for (var x = -diag * 0.25; x <= width + diag * 0.25; x += stepX) {
          drawSingleAt(x + rowOffset, y);
        }
      }
    }

    ctx.restore();
  }

  function triggerBlobDownload(bytes, filename, mimeType) {
    var blob = new Blob([bytes], { type: mimeType || 'application/octet-stream' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () {
      URL.revokeObjectURL(url);
    }, 5000);
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({ img: img, url: url, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('Unable to decode image: ' + file.name));
      };
      img.src = url;
    });
  }

  function readFileAsArrayBuffer(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        resolve(reader.result);
      };
      reader.onerror = function () {
        reject(new Error('Failed to read file: ' + file.name));
      };
      reader.readAsArrayBuffer(file);
    });
  }

  function ensurePdfJsWorker() {
    if (typeof window !== 'undefined' && window.pdfjsLib && window.pdfjsLib.GlobalWorkerOptions) {
      if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      }
    }
  }

  // ============================================================================
  // CONTROLLER 1: JPG to PDF
  // ============================================================================
  function initJpgToPdf() {
    if (typeof jQuery === 'undefined') return;
    var $ = jQuery;
    var items = [];
    var latestPdfBytes = null;

    function getOptions() {
      return {
        pageSize: $('#page-size').val() || 'a4',
        orientation: $('#orientation').val() || 'auto',
        marginMm: Number($('#margin').val() || 10),
        fitMode: $('#fit-mode').val() || 'contain',
        quality: Number($('#jpeg-quality').val() || 0.92),
        filename: ($('#output-filename').val() || 'images.pdf').trim() || 'images.pdf'
      };
    }

    function renderFileList() {
      var $list = $('#jpg-file-list');
      var $count = $('#jpg-file-count');
      $count.text(items.length + (items.length === 1 ? ' image selected' : ' images selected'));

      if (items.length === 0) {
        $list.html('<div class="alert">No images added yet. Drop JPG, PNG, or WebP images above to start.</div>');
        return;
      }

      var html = '';
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        html += '<div class="pdf-file-item" data-index="' + i + '">';
        html += '<span class="pdf-file-index">' + (i + 1) + '</span>';
        html += '<img class="pdf-file-thumb" src="' + escapeHtml(it.url) + '" alt="">';
        html += '<div class="pdf-file-meta">';
        html += '<div class="pdf-file-name" title="' + escapeHtml(it.file.name) + '">' + escapeHtml(it.file.name) + '</div>';
        html += '<div class="pdf-file-details">' + it.width + ' × ' + it.height + ' px · ' + formatBytes(it.file.size) + '</div>';
        html += '</div>';
        html += '<div class="pdf-file-actions">';
        html += '<button type="button" class="pdf-icon-btn js-move-up" data-index="' + i + '" title="Move Up" ' + (i === 0 ? 'disabled' : '') + '>&uarr;</button>';
        html += '<button type="button" class="pdf-icon-btn js-move-down" data-index="' + i + '" title="Move Down" ' + (i === items.length - 1 ? 'disabled' : '') + '>&darr;</button>';
        html += '<button type="button" class="pdf-icon-btn danger js-remove-item" data-index="' + i + '" title="Remove">&times;</button>';
        html += '</div>';
        html += '</div>';
      }
      $list.html(html);
    }

    function generatePdf() {
      var $out = $('#output');
      if (items.length === 0) {
        latestPdfBytes = null;
        if (window.ot && ot.clearDownload) ot.clearDownload();
        $out.html('<div class="alert">Add one or more images to generate a PDF document.</div>');
        return;
      }

      try {
        var opts = getOptions();
        var pages = [];
        var cardsHtml = '';

        for (var i = 0; i < items.length; i++) {
          var it = items[i];
          var canvas = document.createElement('canvas');
          canvas.width = it.width;
          canvas.height = it.height;
          var ctx = canvas.getContext('2d');
          // Fill white background for transparent PNG/WebP
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(it.img, 0, 0);

          var jpegDataUrl = canvas.toDataURL('image/jpeg', opts.quality);
          var jpegBytes = dataUrlToUint8Array(jpegDataUrl);
          var layout = computePageLayout(it.width, it.height, opts);

          pages.push({
            jpegBytes: jpegBytes,
            widthPx: it.width,
            heightPx: it.height,
            pageWidthPt: layout.pageWidthPt,
            pageHeightPt: layout.pageHeightPt,
            drawX: layout.drawX,
            drawY: layout.drawY,
            drawW: layout.drawW,
            drawH: layout.drawH
          });

          cardsHtml += '<div class="pdf-page-card">';
          cardsHtml += '<div class="pdf-page-card-header"><span>Page ' + (i + 1) + '</span><span>' + Math.round(layout.pageWidthPt) + ' × ' + Math.round(layout.pageHeightPt) + ' pt</span></div>';
          cardsHtml += '<div class="pdf-page-preview-wrap"><img class="pdf-page-preview-img" src="' + escapeHtml(it.url) + '" alt="Page ' + (i + 1) + '"></div>';
          cardsHtml += '<div class="pdf-page-card-footer"><span class="pdf-page-meta">' + escapeHtml(it.file.name) + '</span><span>' + formatBytes(jpegBytes.length) + '</span></div>';
          cardsHtml += '</div>';
        }

        latestPdfBytes = buildPdfFromJpegs(pages);
        var fname = opts.filename.toLowerCase().endsWith('.pdf') ? opts.filename : opts.filename + '.pdf';

        if (window.ot && ot.setBlobDownload) {
          ot.setBlobDownload({
            filename: fname,
            content: latestPdfBytes,
            type: 'application/pdf'
          });
        }

        var summaryHtml = '<div class="pdf-status-bar"><div class="pdf-status-header">';
        summaryHtml += '<div class="pdf-status-text">PDF Ready · ' + pages.length + (pages.length === 1 ? ' Page' : ' Pages') + ' · ' + formatBytes(latestPdfBytes.length) + '</div>';
        summaryHtml += '<button type="button" class="btn btn-execute btn-sm" id="btn-download-pdf">Download PDF (' + escapeHtml(fname) + ')</button>';
        summaryHtml += '</div></div>';
        summaryHtml += '<div class="pdf-output-grid">' + cardsHtml + '</div>';

        $out.html(summaryHtml);
      } catch (err) {
        $out.html('<div class="alert"><strong class="text-error">Failed to generate PDF:</strong> ' + escapeHtml(err.message) + '</div>');
      }
    }

    function addFiles(fileList) {
      if (!fileList || !fileList.length) return;
      var files = Array.from(fileList).filter(function (f) {
        return /^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name);
      });
      if (!files.length) {
        if (window.showMessage) showMessage('Please select valid image files (JPG, PNG, WebP).', true);
        return;
      }

      Promise.all(files.map(function (file) {
        return loadImageFromFile(file).then(function (loaded) {
          return {
            file: file,
            img: loaded.img,
            url: loaded.url,
            width: loaded.width,
            height: loaded.height
          };
        });
      })).then(function (loadedItems) {
        items = items.concat(loadedItems);
        renderFileList();
        if ($('#auto-update').prop('checked')) {
          generatePdf();
        }
      }).catch(function (err) {
        if (window.showMessage) showMessage(err.message, true);
      });
    }

    $('#jpg-dropzone').on('dragover', function (e) {
      e.preventDefault();
      $(this).addClass('hover');
    }).on('dragleave', function () {
      $(this).removeClass('hover');
    }).on('drop', function (e) {
      e.preventDefault();
      $(this).removeClass('hover');
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt && dt.files) addFiles(dt.files);
    });

    $('#jpg-file-input').on('change', function () {
      addFiles(this.files);
      this.value = '';
    });

    $('#btn-add-more-images').on('click', function () {
      $('#jpg-file-input').trigger('click');
    });

    $('#btn-clear-images').on('click', function () {
      for (var i = 0; i < items.length; i++) {
        URL.revokeObjectURL(items[i].url);
      }
      items = [];
      renderFileList();
      generatePdf();
    });

    $('#jpg-file-list').on('click', '.js-move-up', function () {
      var idx = Number($(this).data('index'));
      if (idx > 0) {
        var tmp = items[idx - 1];
        items[idx - 1] = items[idx];
        items[idx] = tmp;
        renderFileList();
        if ($('#auto-update').prop('checked')) generatePdf();
      }
    }).on('click', '.js-move-down', function () {
      var idx = Number($(this).data('index'));
      if (idx < items.length - 1) {
        var tmp = items[idx + 1];
        items[idx + 1] = items[idx];
        items[idx] = tmp;
        renderFileList();
        if ($('#auto-update').prop('checked')) generatePdf();
      }
    }).on('click', '.js-remove-item', function () {
      var idx = Number($(this).data('index'));
      if (items[idx]) {
        URL.revokeObjectURL(items[idx].url);
        items.splice(idx, 1);
        renderFileList();
        if ($('#auto-update').prop('checked')) generatePdf();
      }
    });

    $('#output').on('click', '#btn-download-pdf', function () {
      if (!latestPdfBytes) return;
      var opts = getOptions();
      var fname = opts.filename.toLowerCase().endsWith('.pdf') ? opts.filename : opts.filename + '.pdf';
      triggerBlobDownload(latestPdfBytes, fname, 'application/pdf');
    });

    $('.js-pdf-option').on('change input', function () {
      if ($('#auto-update').prop('checked') && items.length > 0) {
        generatePdf();
      }
    });

    renderFileList();
    generatePdf();
    return generatePdf;
  }

  // ============================================================================
  // CONTROLLER 2: PDF to JPG
  // ============================================================================
  function initPdfToJpg() {
    if (typeof jQuery === 'undefined') return;
    var $ = jQuery;
    var currentFile = null;
    var currentPdfBytes = null;
    var renderedPages = [];
    var renderJobId = 0;

    function getOptions() {
      return {
        format: ($('#image-format').val() || 'jpeg').toLowerCase(),
        scale: Number($('#render-scale').val() || 2),
        quality: Number($('#jpeg-quality').val() || 0.92),
        pageRange: ($('#page-range').val() || '').trim()
      };
    }

    function convertPdf() {
      var $out = $('#output');
      if (!currentFile || !currentPdfBytes) {
        renderedPages = [];
        $out.html('<div class="alert">Select or drop a PDF file on the left to convert its pages into JPG/PNG images.</div>');
        return;
      }

      if (typeof window.pdfjsLib === 'undefined') {
        $out.html('<div class="alert"><strong class="text-error">PDF.js library is still loading.</strong> Please wait a moment and try again.</div>');
        return;
      }

      ensurePdfJsWorker();
      var jobId = ++renderJobId;
      var opts = getOptions();
      var mimeType = opts.format === 'png' ? 'image/png' : 'image/jpeg';
      var ext = opts.format === 'png' ? 'png' : 'jpg';
      var baseName = currentFile.name.replace(/\.pdf$/i, '') || 'document';

      $out.html(
        '<div class="pdf-status-bar">' +
        '<div class="pdf-status-header"><span class="pdf-status-text" id="pdf-render-status">Opening PDF document...</span></div>' +
        '<div class="pdf-progress-track"><div class="pdf-progress-fill" id="pdf-render-progress" style="width: 5%"></div></div>' +
        '</div>'
      );

      var dataCopy = currentPdfBytes.slice(0);
      window.pdfjsLib.getDocument({ data: dataCopy }).promise.then(function (pdfDoc) {
        if (jobId !== renderJobId) return;
        var totalPages = pdfDoc.numPages;
        $('#pdf-file-info').text(currentFile.name + ' · ' + totalPages + (totalPages === 1 ? ' page · ' : ' pages · ') + formatBytes(currentFile.size));

        var targetPages = parsePageRange(opts.pageRange, totalPages);
        if (targetPages.length === 0) {
          $out.html('<div class="alert"><strong class="text-error">No matching pages in range.</strong> This PDF has ' + totalPages + ' page(s).</div>');
          return;
        }

        renderedPages = [];
        var chain = Promise.resolve();

        targetPages.forEach(function (pageNum, idx) {
          chain = chain.then(function () {
            if (jobId !== renderJobId) return;
            var pct = Math.round(((idx) / targetPages.length) * 100);
            $('#pdf-render-status').text('Rendering page ' + pageNum + ' (' + (idx + 1) + ' of ' + targetPages.length + ')...');
            $('#pdf-render-progress').css('width', Math.max(8, pct) + '%');

            return pdfDoc.getPage(pageNum).then(function (page) {
              var viewport = page.getViewport({ scale: opts.scale });
              var canvas = document.createElement('canvas');
              canvas.width = Math.round(viewport.width);
              canvas.height = Math.round(viewport.height);
              var ctx = canvas.getContext('2d');
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, canvas.width, canvas.height);

              return page.render({ canvasContext: ctx, viewport: viewport }).promise.then(function () {
                var dataUrl = canvas.toDataURL(mimeType, opts.quality);
                var imgBytes = dataUrlToUint8Array(dataUrl);
                var fileName = baseName + '-page-' + pageNum + '.' + ext;
                renderedPages.push({
                  pageNum: pageNum,
                  width: canvas.width,
                  height: canvas.height,
                  dataUrl: dataUrl,
                  bytes: imgBytes,
                  fileName: fileName,
                  mimeType: mimeType
                });
              });
            });
          });
        });

        return chain.then(function () {
          if (jobId !== renderJobId) return;
          var html = '<div class="pdf-status-bar"><div class="pdf-status-header">';
          html += '<div class="pdf-status-text">Converted ' + renderedPages.length + (renderedPages.length === 1 ? ' page' : ' pages') + ' to ' + ext.toUpperCase() + '</div>';
          html += '<div class="pdf-toolbar-actions">';
          if (renderedPages.length > 1) {
            html += '<button type="button" class="btn btn-execute btn-sm" id="btn-download-all-zip">Download All (.ZIP)</button>';
          } else if (renderedPages.length === 1) {
            html += '<button type="button" class="btn btn-execute btn-sm js-download-single" data-idx="0">Download ' + ext.toUpperCase() + '</button>';
          }
          html += '</div></div></div>';

          html += '<div class="pdf-output-grid">';
          for (var i = 0; i < renderedPages.length; i++) {
            var rp = renderedPages[i];
            html += '<div class="pdf-page-card">';
            html += '<div class="pdf-page-card-header"><span>Page ' + rp.pageNum + '</span><span>' + rp.width + ' × ' + rp.height + ' px</span></div>';
            html += '<div class="pdf-page-preview-wrap"><img class="pdf-page-preview-img" src="' + rp.dataUrl + '" alt="Page ' + rp.pageNum + '"></div>';
            html += '<div class="pdf-page-card-footer">';
            html += '<span class="pdf-page-meta">' + formatBytes(rp.bytes.length) + '</span>';
            html += '<button type="button" class="btn btn-secondary btn-sm js-download-single" data-idx="' + i + '">Download</button>';
            html += '</div></div>';
          }
          html += '</div>';
          $out.html(html);
        });
      }).catch(function (err) {
        if (jobId !== renderJobId) return;
        $out.html('<div class="alert"><strong class="text-error">Unable to render PDF:</strong> ' + escapeHtml(err && err.message ? err.message : String(err)) + '</div>');
      });
    }

    function loadPdfFile(file) {
      if (!file) return;
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        if (window.showMessage) showMessage('Please select a valid PDF (.pdf) file.', true);
        return;
      }
      currentFile = file;
      $('#pdf-file-info').text(file.name + ' · ' + formatBytes(file.size));
      readFileAsArrayBuffer(file).then(function (buf) {
        currentPdfBytes = new Uint8Array(buf);
        convertPdf();
      }).catch(function (err) {
        if (window.showMessage) showMessage(err.message, true);
      });
    }

    $('#pdf-dropzone').on('dragover', function (e) {
      e.preventDefault();
      $(this).addClass('hover');
    }).on('dragleave', function () {
      $(this).removeClass('hover');
    }).on('drop', function (e) {
      e.preventDefault();
      $(this).removeClass('hover');
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files[0]) loadPdfFile(dt.files[0]);
    });

    $('#pdf-file-input').on('change', function () {
      if (this.files && this.files[0]) loadPdfFile(this.files[0]);
    });

    $('#output').on('click', '.js-download-single', function () {
      var idx = Number($(this).data('idx'));
      var rp = renderedPages[idx];
      if (rp) {
        triggerBlobDownload(rp.bytes, rp.fileName, rp.mimeType);
      }
    }).on('click', '#btn-download-all-zip', function () {
      if (!renderedPages.length) return;
      var entries = renderedPages.map(function (rp) {
        return { name: rp.fileName, data: rp.bytes };
      });
      var zipBytes = buildZip(entries);
      var baseName = (currentFile ? currentFile.name.replace(/\.pdf$/i, '') : 'pdf-images') + '-images.zip';
      triggerBlobDownload(zipBytes, baseName, 'application/zip');
    });

    $('#image-format').on('change', function () {
      var isPng = $(this).val() === 'png';
      $('#jpeg-quality-setting').toggle(!isPng);
    });

    $('.js-pdf-option').on('change input', function () {
      if ($('#auto-update').prop('checked') && currentPdfBytes) {
        convertPdf();
      }
    });

    convertPdf();
    return convertPdf;
  }

  // ============================================================================
  // CONTROLLER 3: Add Watermark (Image & PDF)
  // ============================================================================
  function initWatermark() {
    if (typeof jQuery === 'undefined') return;
    var $ = jQuery;
    var sourceKind = null; // 'image' | 'pdf'
    var sourceFile = null;
    var sourceImageObj = null;
    var sourcePdfBytes = null;
    var logoImageObj = null;
    var latestOutput = null; // { bytes, filename, mimeType }
    var wmJobId = 0;

    function getWatermarkOptions() {
      return {
        type: $('#wm-type').val() || 'text',
        text: $('#wm-text').val() != null ? $('#wm-text').val() : 'CONFIDENTIAL',
        color: $('#wm-color-text').val() || '#ef4444',
        fontSize: Number($('#wm-font-size').val() || 42),
        logoScale: Number($('#wm-logo-scale').val() || 25),
        placement: $('#wm-placement').val() || 'tiled',
        tileSpacing: $('#wm-tile-spacing').val() || 'normal',
        opacity: Number($('#wm-opacity').val() || 25),
        rotation: Number($('#wm-rotation').val() || -35)
      };
    }

    function applyWatermark() {
      var $out = $('#output');
      if (!sourceFile) {
        latestOutput = null;
        if (window.ot && ot.clearDownload) ot.clearDownload();
        $out.html('<div class="alert">Select or drop an Image (JPG, PNG, WebP) or a PDF (.pdf) document to apply a watermark.</div>');
        return;
      }

      var opts = getWatermarkOptions();
      if (opts.type === 'image' && !logoImageObj) {
        $out.html('<div class="alert">Please select a Watermark Logo Image in the Settings panel on the right, or switch Watermark Type back to Text.</div>');
        return;
      }

      if (sourceKind === 'image' && sourceImageObj) {
        var canvas = document.createElement('canvas');
        canvas.width = sourceImageObj.width;
        canvas.height = sourceImageObj.height;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(sourceImageObj.img, 0, 0);
        drawWatermark(ctx, canvas.width, canvas.height, opts, logoImageObj ? logoImageObj.img : null);

        var isPng = /\.png$/i.test(sourceFile.name) || sourceFile.type === 'image/png';
        var mimeType = isPng ? 'image/png' : 'image/jpeg';
        var ext = isPng ? 'png' : 'jpg';
        var dataUrl = canvas.toDataURL(mimeType, 0.92);
        var outBytes = dataUrlToUint8Array(dataUrl);
        var outName = sourceFile.name.replace(/\.[^.]+$/, '') + '-watermarked.' + ext;

        latestOutput = { bytes: outBytes, filename: outName, mimeType: mimeType };
        if (window.ot && ot.setBlobDownload) {
          ot.setBlobDownload({ filename: outName, content: outBytes, type: mimeType });
        }

        var html = '<div class="pdf-status-bar"><div class="pdf-status-header">';
        html += '<div class="pdf-status-text">Watermarked Image Ready · ' + canvas.width + ' × ' + canvas.height + ' px · ' + formatBytes(outBytes.length) + '</div>';
        html += '<button type="button" class="btn btn-execute btn-sm" id="btn-download-wm">Download Watermarked Image</button>';
        html += '</div></div>';
        html += '<div class="pdf-output-single"><div class="pdf-page-card">';
        html += '<div class="pdf-page-card-header"><span>Preview</span><span>' + escapeHtml(outName) + '</span></div>';
        html += '<div class="pdf-page-preview-wrap"><img class="pdf-page-preview-img" src="' + dataUrl + '" alt="Watermarked preview"></div>';
        html += '</div></div>';
        $out.html(html);
        return;
      }

      if (sourceKind === 'pdf' && sourcePdfBytes) {
        if (typeof window.pdfjsLib === 'undefined') {
          $out.html('<div class="alert"><strong class="text-error">PDF.js library is still loading.</strong> Please wait a moment and try again.</div>');
          return;
        }
        ensurePdfJsWorker();
        var jobId = ++wmJobId;

        $out.html(
          '<div class="pdf-status-bar">' +
          '<div class="pdf-status-header"><span class="pdf-status-text" id="wm-pdf-status">Applying watermark to PDF pages...</span></div>' +
          '<div class="pdf-progress-track"><div class="pdf-progress-fill" id="wm-pdf-progress" style="width: 10%"></div></div>' +
          '</div>'
        );

        var dataCopy = sourcePdfBytes.slice(0);
        window.pdfjsLib.getDocument({ data: dataCopy }).promise.then(function (pdfDoc) {
          if (jobId !== wmJobId) return;
          var totalPages = pdfDoc.numPages;
          var pdfPages = [];
          var cardsHtml = '';
          var chain = Promise.resolve();

          var loopPage = function (pageNum) {
            chain = chain.then(function () {
              if (jobId !== wmJobId) return;
              var pct = Math.round(((pageNum - 1) / totalPages) * 100);
              $('#wm-pdf-status').text('Watermarking page ' + pageNum + ' of ' + totalPages + '...');
              $('#wm-pdf-progress').css('width', Math.max(10, pct) + '%');

              return pdfDoc.getPage(pageNum).then(function (page) {
                var origVp = page.getViewport({ scale: 1 });
                var renderVp = page.getViewport({ scale: 2 });
                var canvas = document.createElement('canvas');
                canvas.width = Math.round(renderVp.width);
                canvas.height = Math.round(renderVp.height);
                var ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);

                return page.render({ canvasContext: ctx, viewport: renderVp }).promise.then(function () {
                  drawWatermark(ctx, canvas.width, canvas.height, opts, logoImageObj ? logoImageObj.img : null);
                  var jpegUrl = canvas.toDataURL('image/jpeg', 0.92);
                  var jpegBytes = dataUrlToUint8Array(jpegUrl);

                  pdfPages.push({
                    jpegBytes: jpegBytes,
                    widthPx: canvas.width,
                    heightPx: canvas.height,
                    pageWidthPt: origVp.width,
                    pageHeightPt: origVp.height,
                    drawX: 0,
                    drawY: 0,
                    drawW: origVp.width,
                    drawH: origVp.height
                  });

                  cardsHtml += '<div class="pdf-page-card">';
                  cardsHtml += '<div class="pdf-page-card-header"><span>Page ' + pageNum + '</span><span>' + Math.round(origVp.width) + ' × ' + Math.round(origVp.height) + ' pt</span></div>';
                  cardsHtml += '<div class="pdf-page-preview-wrap"><img class="pdf-page-preview-img" src="' + jpegUrl + '" alt="Page ' + pageNum + '"></div>';
                  cardsHtml += '</div>';
                });
              });
            });
          };

          for (var p = 1; p <= totalPages; p++) {
            loopPage(p);
          }

          return chain.then(function () {
            if (jobId !== wmJobId) return;
            var outPdfBytes = buildPdfFromJpegs(pdfPages);
            var outName = sourceFile.name.replace(/\.pdf$/i, '') + '-watermarked.pdf';
            latestOutput = { bytes: outPdfBytes, filename: outName, mimeType: 'application/pdf' };

            if (window.ot && ot.setBlobDownload) {
              ot.setBlobDownload({ filename: outName, content: outPdfBytes, type: 'application/pdf' });
            }

            var html = '<div class="pdf-status-bar"><div class="pdf-status-header">';
            html += '<div class="pdf-status-text">Watermarked PDF Ready · ' + totalPages + (totalPages === 1 ? ' Page' : ' Pages') + ' · ' + formatBytes(outPdfBytes.length) + '</div>';
            html += '<button type="button" class="btn btn-execute btn-sm" id="btn-download-wm">Download Watermarked PDF</button>';
            html += '</div></div>';
            html += '<div class="pdf-output-grid">' + cardsHtml + '</div>';
            $out.html(html);
          });
        }).catch(function (err) {
          if (jobId !== wmJobId) return;
          $out.html('<div class="alert"><strong class="text-error">Failed to watermark PDF:</strong> ' + escapeHtml(err && err.message ? err.message : String(err)) + '</div>');
        });
      }
    }

    function handleSourceFile(file) {
      if (!file) return;
      var isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
      var isImg = /^image\//i.test(file.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name);

      if (!isPdf && !isImg) {
        if (window.showMessage) showMessage('Please select an Image (JPG, PNG, WebP) or PDF (.pdf) file.', true);
        return;
      }

      sourceFile = file;
      if (isPdf) {
        sourceKind = 'pdf';
        $('#wm-file-info').text('PDF: ' + file.name + ' (' + formatBytes(file.size) + ')');
        readFileAsArrayBuffer(file).then(function (buf) {
          sourcePdfBytes = new Uint8Array(buf);
          applyWatermark();
        });
      } else {
        sourceKind = 'image';
        loadImageFromFile(file).then(function (loaded) {
          if (sourceImageObj && sourceImageObj.url) URL.revokeObjectURL(sourceImageObj.url);
          sourceImageObj = loaded;
          $('#wm-file-info').text('Image: ' + file.name + ' (' + loaded.width + ' × ' + loaded.height + ' px · ' + formatBytes(file.size) + ')');
          applyWatermark();
        }).catch(function (err) {
          if (window.showMessage) showMessage(err.message, true);
        });
      }
    }

    $('#wm-dropzone').on('dragover', function (e) {
      e.preventDefault();
      $(this).addClass('hover');
    }).on('dragleave', function () {
      $(this).removeClass('hover');
    }).on('drop', function (e) {
      e.preventDefault();
      $(this).removeClass('hover');
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files[0]) handleSourceFile(dt.files[0]);
    });

    $('#wm-file-input').on('change', function () {
      if (this.files && this.files[0]) handleSourceFile(this.files[0]);
    });

    $('#wm-logo-input').on('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      loadImageFromFile(file).then(function (loaded) {
        if (logoImageObj && logoImageObj.url) URL.revokeObjectURL(logoImageObj.url);
        logoImageObj = loaded;
        $('#wm-logo-label').text(file.name + ' (' + loaded.width + '×' + loaded.height + ')');
        if ($('#auto-update').prop('checked')) applyWatermark();
      }).catch(function (err) {
        if (window.showMessage) showMessage(err.message, true);
      });
    });

    $('#wm-type').on('change', function () {
      var isImage = $(this).val() === 'image';
      $('.wm-text-only').toggle(!isImage);
      $('.wm-image-only').toggle(isImage);
      if ($('#auto-update').prop('checked')) applyWatermark();
    });

    $('#wm-placement').on('change', function () {
      var isTiled = $(this).val() === 'tiled';
      $('#wm-tile-spacing-setting').toggle(isTiled);
    });

    $('#wm-color-picker').on('input change', function () {
      $('#wm-color-text').val($(this).val());
      if ($('#auto-update').prop('checked')) applyWatermark();
    });

    $('#wm-color-text').on('input change', function () {
      var v = $(this).val().trim();
      if (/^#[0-9a-fA-F]{6}$/.test(v)) {
        $('#wm-color-picker').val(v);
      }
      if ($('#auto-update').prop('checked')) applyWatermark();
    });

    $('#wm-opacity').on('input change', function () {
      $('#wm-opacity-val').text($(this).val() + '%');
    });

    $('#wm-rotation').on('input change', function () {
      $('#wm-rotation-val').text($(this).val() + '°');
    });

    var debounceTimer = null;
    $('.js-pdf-option').on('input change', function () {
      if (!$('#auto-update').prop('checked') || !sourceFile) return;
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(function () {
        applyWatermark();
      }, sourceKind === 'pdf' ? 220 : 40);
    });

    $('#output').on('click', '#btn-download-wm', function () {
      if (!latestOutput) return;
      triggerBlobDownload(latestOutput.bytes, latestOutput.filename, latestOutput.mimeType);
    });

    applyWatermark();
    return applyWatermark;
  }

  // ============================================================================
  // 4. IMAGE TO TEXT (OCR) HELPERS & CONTROLLER
  // ============================================================================
  function preprocessOcrPixels(rgba, mode) {
    var m = String(mode || 'none').toLowerCase();
    if (!rgba || m === 'none') return rgba;

    var len = rgba.length;
    var i;

    if (m === 'grayscale') {
      for (i = 0; i < len; i += 4) {
        var gray = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
        rgba[i] = gray;
        rgba[i + 1] = gray;
        rgba[i + 2] = gray;
      }
      return rgba;
    }

    if (m === 'contrast') {
      var factor = 1.65;
      for (i = 0; i < len; i += 4) {
        var lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
        var c = Math.round((lum - 128) * factor + 128);
        if (c < 0) c = 0;
        if (c > 255) c = 255;
        rgba[i] = c;
        rgba[i + 1] = c;
        rgba[i + 2] = c;
      }
      return rgba;
    }

    if (m === 'invert') {
      for (i = 0; i < len; i += 4) {
        var ir = 255 - rgba[i];
        var ig = 255 - rgba[i + 1];
        var ib = 255 - rgba[i + 2];
        var ilum = Math.round(0.299 * ir + 0.587 * ig + 0.114 * ib);
        rgba[i] = ilum;
        rgba[i + 1] = ilum;
        rgba[i + 2] = ilum;
      }
      return rgba;
    }

    if (m === 'threshold') {
      var sum = 0;
      var count = Math.max(1, len >>> 2);
      var lums = new Uint8Array(count);
      var idx = 0;
      for (i = 0; i < len; i += 4) {
        var g = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
        lums[idx++] = g;
        sum += g;
      }
      var avg = sum / count;
      var cutoff = Math.max(60, Math.min(200, Math.round(avg * 0.92)));
      idx = 0;
      for (i = 0; i < len; i += 4) {
        var bin = lums[idx++] >= cutoff ? 255 : 0;
        rgba[i] = bin;
        rgba[i + 1] = bin;
        rgba[i + 2] = bin;
      }
      return rgba;
    }

    return rgba;
  }

  function formatOcrText(rawText, whitespaceMode) {
    var text = String(rawText == null ? '' : rawText).replace(/\r\n?/g, '\n');
    var mode = String(whitespaceMode || 'preserve').toLowerCase();

    var lines = text.split('\n').map(function (line) {
      return line.replace(/[ \t]+$/g, '');
    });

    if (mode === 'trim-empty') {
      lines = lines.filter(function (line) {
        return line.trim().length > 0;
      });
      return lines.join('\n').trim();
    }

    if (mode === 'merge-lines') {
      var normalized = lines.join('\n').trim();
      if (!normalized) return '';
      var paragraphs = normalized.split(/\n{2,}/);
      return paragraphs.map(function (p) {
        return p.split('\n').map(function (l) { return l.trim(); }).filter(Boolean).join(' ');
      }).filter(Boolean).join('\n\n');
    }

    return lines.join('\n').trim();
  }

  function computeTextMetrics(text) {
    var s = String(text == null ? '' : text);
    var trimmed = s.trim();
    var chars = s.length;
    var words = trimmed ? trimmed.split(/\s+/).length : 0;
    var lines = s.length === 0 ? 0 : s.replace(/\r\n?/g, '\n').split('\n').length;
    return {
      chars: chars,
      words: words,
      lines: lines
    };
  }

  function combineOcrResults(items, separatorMode) {
    var list = Array.isArray(items) ? items : [];
    var sep = String(separatorMode || 'newline').toLowerCase();
    var chunks = [];
    var confSum = 0;
    var confCount = 0;

    for (var i = 0; i < list.length; i++) {
      var item = list[i] || {};
      var txt = String(item.text == null ? '' : item.text).trim();
      if (typeof item.confidence === 'number' && !isNaN(item.confidence) && item.confidence >= 0) {
        confSum += item.confidence;
        confCount++;
      }
      if (sep === 'header') {
        var header = '--- [' + (i + 1) + '] ' + (item.filename || ('Image ' + (i + 1))) + ' ---';
        chunks.push(txt ? (header + '\n' + txt) : (header + '\n(No text detected)'));
      } else if (txt) {
        chunks.push(txt);
      }
    }

    var combinedText = chunks.join('\n\n');
    var avgConfidence = confCount > 0 ? Number((confSum / confCount).toFixed(1)) : 0;
    var metrics = computeTextMetrics(combinedText);

    return {
      text: combinedText,
      averageConfidence: avgConfidence,
      chars: metrics.chars,
      words: metrics.words,
      lines: metrics.lines
    };
  }

  function initImageToText() {
    var items = [];
    var nextId = 1;
    var ocrJobId = 0;
    var lastConfidence = null;
    var activeWorker = null;
    var activeWorkerLang = null;
    var activeLogger = null;

    function buildOcrCanvas(item, preprocessMode) {
      var rot = ((item.rotation % 360) + 360) % 360;
      var swapDims = rot === 90 || rot === 270;
      var w = swapDims ? item.height : item.width;
      var h = swapDims ? item.width : item.height;

      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, w);
      canvas.height = Math.max(1, h);
      var ctx = canvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      if (rot !== 0) {
        ctx.rotate((rot * Math.PI) / 180);
      }
      ctx.drawImage(item.img, -item.width / 2, -item.height / 2, item.width, item.height);
      ctx.restore();

      if (preprocessMode && preprocessMode !== 'none') {
        var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        preprocessOcrPixels(imgData.data, preprocessMode);
        ctx.putImageData(imgData, 0, 0);
      }

      return canvas;
    }

    function recognizeCanvas(canvas, lang, onProgress) {
      if (!window.Tesseract) {
        return Promise.reject(new Error('Tesseract.js OCR engine is not loaded. Please check your connection and try again.'));
      }
      activeLogger = onProgress;

      if (activeWorker && activeWorkerLang === lang && typeof activeWorker.recognize === 'function') {
        return activeWorker.recognize(canvas);
      }

      var cleanupPromise = Promise.resolve();
      if (activeWorker && typeof activeWorker.terminate === 'function') {
        var oldWorker = activeWorker;
        activeWorker = null;
        activeWorkerLang = null;
        cleanupPromise = Promise.resolve(oldWorker.terminate()).catch(function () {});
      }

      return cleanupPromise.then(function () {
        if (typeof window.Tesseract.createWorker === 'function') {
          return window.Tesseract.createWorker(lang, 1, {
            logger: function (m) {
              if (activeLogger) activeLogger(m);
            }
          }).then(function (worker) {
            if (worker && typeof worker.recognize === 'function') {
              activeWorker = worker;
              activeWorkerLang = lang;
              return worker.recognize(canvas);
            }
            return window.Tesseract.recognize(canvas, lang, {
              logger: function (m) {
                if (activeLogger) activeLogger(m);
              }
            });
          }).catch(function () {
            return window.Tesseract.recognize(canvas, lang, {
              logger: function (m) {
                if (activeLogger) activeLogger(m);
              }
            });
          });
        }

        return window.Tesseract.recognize(canvas, lang, {
          logger: function (m) {
            if (activeLogger) activeLogger(m);
          }
        });
      });
    }

    function updateDownloadAndMetrics(text, confidence) {
      var metrics = computeTextMetrics(text);
      var outFilename = ($('#ocr-output-filename').val() || 'extracted-text.txt').trim() || 'extracted-text.txt';
      if (!/\.(txt|md|log|csv|json)$/i.test(outFilename)) {
        outFilename += '.txt';
      }

      if (text && text.length > 0) {
        var utf8Bytes = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(text)
          : stringToAsciiBytes(text);
        if (window.ot && ot.setBlobDownload) {
          ot.setBlobDownload({
            filename: outFilename,
            content: utf8Bytes,
            type: 'text/plain;charset=utf-8'
          });
        }
      } else if (window.ot && ot.clearDownload) {
        ot.clearDownload();
      }

      var badgesHtml = '';
      badgesHtml += '<span class="ocr-metric-badge">Words: <strong>' + metrics.words + '</strong></span>';
      badgesHtml += '<span class="ocr-metric-badge">Chars: <strong>' + metrics.chars + '</strong></span>';
      badgesHtml += '<span class="ocr-metric-badge">Lines: <strong>' + metrics.lines + '</strong></span>';
      if (typeof confidence === 'number' && !isNaN(confidence) && confidence > 0) {
        badgesHtml += '<span class="ocr-metric-badge">Confidence: <strong>' + confidence.toFixed(1) + '%</strong></span>';
      }
      $('#ocr-metrics-row').html(badgesHtml);
    }

    function renderFileList() {
      var $list = $('#ocr-file-list');
      var $count = $('#ocr-file-count');
      $count.text(items.length + (items.length === 1 ? ' image selected' : ' images selected'));

      if (items.length === 0) {
        $list.empty();
        return;
      }

      var html = '';
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var rotInfo = it.rotation ? ' · Rotated ' + it.rotation + '°' : '';
        html += '<div class="pdf-file-item" data-id="' + it.id + '">';
        html += '<span class="pdf-file-index">' + (i + 1) + '</span>';
        html += '<img class="pdf-file-thumb" src="' + it.url + '" alt="' + escapeHtml(it.name) + '" style="transform:rotate(' + (it.rotation || 0) + 'deg)">';
        html += '<div class="pdf-file-meta">';
        html += '<div class="pdf-file-name" title="' + escapeHtml(it.name) + '">' + escapeHtml(it.name) + '</div>';
        html += '<div class="pdf-file-details">' + it.width + ' × ' + it.height + ' px · ' + formatBytes(it.size) + rotInfo + '</div>';
        html += '</div>';
        html += '<div class="pdf-file-actions">';
        html += '<button type="button" class="pdf-icon-btn js-ocr-rot-left" data-idx="' + i + '" title="Rotate Left 90°">↶</button>';
        html += '<button type="button" class="pdf-icon-btn js-ocr-rot-right" data-idx="' + i + '" title="Rotate Right 90°">↷</button>';
        html += '<button type="button" class="pdf-icon-btn js-ocr-move-up" data-idx="' + i + '" title="Move Up"' + (i === 0 ? ' disabled' : '') + '>↑</button>';
        html += '<button type="button" class="pdf-icon-btn js-ocr-move-down" data-idx="' + i + '" title="Move Down"' + (i === items.length - 1 ? ' disabled' : '') + '>↓</button>';
        html += '<button type="button" class="pdf-icon-btn danger js-ocr-remove" data-idx="' + i + '" title="Remove">×</button>';
        html += '</div>';
        html += '</div>';
      }
      $list.html(html);
    }

    function runOcr() {
      var $statusWrap = $('#ocr-status-wrap');
      var $textarea = $('#ocr-output-text');

      if (items.length === 0) {
        ocrJobId++;
        lastConfidence = null;
        $statusWrap.html(
          '<div class="pdf-status-bar"><div class="pdf-status-header">' +
          '<div class="pdf-status-text">Drop, select, or paste (Ctrl+V) one or more images to extract text.</div>' +
          '</div></div>'
        );
        $textarea.val('');
        updateDownloadAndMetrics('', null);
        return;
      }

      var jobId = ++ocrJobId;
      var lang = $('#ocr-lang').val() || 'eng';
      var preprocessMode = $('#ocr-preprocess').val() || 'none';
      var whitespaceMode = $('#ocr-whitespace').val() || 'preserve';
      var separatorMode = $('#ocr-separator').val() || 'newline';
      var total = items.length;
      var rawResults = [];

      function renderProgress(message, pct) {
        if (jobId !== ocrJobId) return;
        var clamped = Math.max(4, Math.min(100, Math.round(pct || 5)));
        $statusWrap.html(
          '<div class="pdf-status-bar">' +
          '<div class="pdf-status-header"><div class="pdf-status-text">' + escapeHtml(message) + '</div></div>' +
          '<div class="pdf-progress-track"><div class="pdf-progress-fill" style="width:' + clamped + '%"></div></div>' +
          '</div>'
        );
      }

      renderProgress('Initializing OCR engine (' + lang + ')...', 8);

      var chain = Promise.resolve();
      var loopItem = function (idx) {
        chain = chain.then(function () {
          if (jobId !== ocrJobId) return;
          var item = items[idx];
          var basePct = (idx / total) * 100;
          var slicePct = 100 / total;

          renderProgress('Preparing image ' + (idx + 1) + ' of ' + total + ' (' + item.name + ')...', basePct + 5);
          var canvas = buildOcrCanvas(item, preprocessMode);

          return recognizeCanvas(canvas, lang, function (m) {
            if (jobId !== ocrJobId || !m) return;
            var statusStr = String(m.status || 'Processing');
            var p = typeof m.progress === 'number' ? m.progress : 0;
            var stepPct = basePct + p * slicePct;
            var friendly = statusStr.charAt(0).toUpperCase() + statusStr.slice(1);
            if (statusStr === 'recognizing text') {
              friendly = 'Recognizing text in image ' + (idx + 1) + ' of ' + total + ' (' + Math.round(p * 100) + '%)';
            } else if (statusStr.indexOf('loading') !== -1 || statusStr.indexOf('initializing') !== -1) {
              friendly = friendly + ' (' + Math.round(p * 100) + '%)';
            }
            renderProgress(friendly + '...', stepPct);
          }).then(function (res) {
            if (jobId !== ocrJobId) return;
            var data = (res && res.data) ? res.data : (res || {});
            var formatted = formatOcrText(data.text || '', whitespaceMode);
            rawResults.push({
              filename: item.name,
              text: formatted,
              confidence: typeof data.confidence === 'number' ? data.confidence : 0
            });
          });
        });
      };

      for (var i = 0; i < total; i++) {
        loopItem(i);
      }

      chain.then(function () {
        if (jobId !== ocrJobId) return;
        var combined = combineOcrResults(rawResults, separatorMode);
        lastConfidence = combined.averageConfidence;

        $textarea.val(combined.text);
        var statusMsg = combined.text
          ? ('OCR Complete · ' + total + (total === 1 ? ' image' : ' images') + ' processed')
          : 'OCR Complete · No readable text detected in the image';

        $statusWrap.html(
          '<div class="pdf-status-bar">' +
          '<div class="pdf-status-header">' +
          '<div class="pdf-status-text">' + escapeHtml(statusMsg) + '</div>' +
          '<div class="pdf-toolbar-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-ocr-text">Copy Text</button>' +
          '<button type="button" class="btn btn-execute btn-sm" id="btn-download-ocr-txt">Download .TXT</button>' +
          '</div>' +
          '</div>' +
          '<div class="ocr-metrics-row" id="ocr-metrics-row"></div>' +
          '</div>'
        );

        updateDownloadAndMetrics(combined.text, lastConfidence);
      }).catch(function (err) {
        if (jobId !== ocrJobId) return;
        $statusWrap.html(
          '<div class="alert"><strong class="text-error">OCR Failed:</strong> ' +
          escapeHtml(err && err.message ? err.message : String(err)) +
          '</div>'
        );
      });
    }

    function addFiles(fileList) {
      if (!fileList || !fileList.length) return;
      var files = Array.prototype.slice.call(fileList).filter(function (f) {
        return f && (/^image\//i.test(f.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(f.name || ''));
      });
      if (files.length === 0) {
        if (window.showMessage) showMessage('Please select valid image files (JPG, PNG, WebP, BMP).', true);
        return;
      }

      Promise.all(files.map(loadImageFromFile)).then(function (loaded) {
        for (var i = 0; i < loaded.length; i++) {
          loaded[i].id = nextId++;
          loaded[i].rotation = 0;
          items.push(loaded[i]);
        }
        renderFileList();
        if ($('#auto-update').prop('checked')) {
          runOcr();
        }
      }).catch(function (err) {
        if (window.showMessage) showMessage(err && err.message ? err.message : 'Failed to load image', true);
      });
    }

    $('#ocr-dropzone').on('dragover', function (e) {
      e.preventDefault();
      $(this).addClass('hover');
    }).on('dragleave', function () {
      $(this).removeClass('hover');
    }).on('drop', function (e) {
      e.preventDefault();
      $(this).removeClass('hover');
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt && dt.files) addFiles(dt.files);
    });

    $('#ocr-file-input').on('change', function () {
      addFiles(this.files);
      this.value = '';
    });

    $('#btn-ocr-add').on('click', function () {
      $('#ocr-file-input').trigger('click');
    });

    $('#btn-ocr-clear').on('click', function () {
      for (var i = 0; i < items.length; i++) {
        if (items[i].url) URL.revokeObjectURL(items[i].url);
      }
      items = [];
      renderFileList();
      runOcr();
    });

    $('#btn-ocr-paste').on('click', function () {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        navigator.clipboard.read().then(function (clipItems) {
          var pastedFiles = [];
          var pChain = Promise.resolve();
          clipItems.forEach(function (clipItem) {
            var imgType = (clipItem.types || []).find(function (t) { return /^image\//i.test(t); });
            if (imgType) {
              pChain = pChain.then(function () {
                return clipItem.getType(imgType).then(function (blob) {
                  var ext = imgType.split('/')[1] || 'png';
                  var file = new File([blob], 'clipboard-' + Date.now() + '.' + ext, { type: imgType });
                  pastedFiles.push(file);
                });
              });
            }
          });
          return pChain.then(function () {
            if (pastedFiles.length > 0) {
              addFiles(pastedFiles);
            } else if (window.showMessage) {
              showMessage('No image found in clipboard. Copy an image or screenshot and press Ctrl+V.', true);
            }
          });
        }).catch(function () {
          if (window.showMessage) showMessage('Press Ctrl+V (or Cmd+V) anywhere on this page to paste an image from clipboard.');
        });
      } else if (window.showMessage) {
        showMessage('Press Ctrl+V (or Cmd+V) anywhere on this page to paste an image from clipboard.');
      }
    });

    $(document).on('paste', function (e) {
      if ($(e.target).is('input, textarea')) return;
      var cd = e.originalEvent && e.originalEvent.clipboardData;
      if (!cd || !cd.items) return;
      var pasted = [];
      for (var i = 0; i < cd.items.length; i++) {
        var item = cd.items[i];
        if (item.kind === 'file' && /^image\//i.test(item.type)) {
          var blob = item.getAsFile();
          if (blob) {
            var ext = (item.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
            var namedFile = new File([blob], 'pasted-image-' + Date.now() + '-' + (i + 1) + '.' + ext, { type: item.type });
            pasted.push(namedFile);
          }
        }
      }
      if (pasted.length > 0) {
        e.preventDefault();
        addFiles(pasted);
        if (window.showMessage) showMessage('Image pasted from clipboard');
      }
    });

    $('#ocr-file-list').on('click', '.js-ocr-rot-left', function () {
      var idx = Number($(this).attr('data-idx'));
      if (items[idx]) {
        items[idx].rotation = ((items[idx].rotation || 0) + 270) % 360;
        renderFileList();
        if ($('#auto-update').prop('checked')) runOcr();
      }
    });

    $('#ocr-file-list').on('click', '.js-ocr-rot-right', function () {
      var idx = Number($(this).attr('data-idx'));
      if (items[idx]) {
        items[idx].rotation = ((items[idx].rotation || 0) + 90) % 360;
        renderFileList();
        if ($('#auto-update').prop('checked')) runOcr();
      }
    });

    $('#ocr-file-list').on('click', '.js-ocr-move-up', function () {
      var idx = Number($(this).attr('data-idx'));
      if (idx > 0 && idx < items.length) {
        var tmp = items[idx - 1];
        items[idx - 1] = items[idx];
        items[idx] = tmp;
        renderFileList();
        if ($('#auto-update').prop('checked')) runOcr();
      }
    });

    $('#ocr-file-list').on('click', '.js-ocr-move-down', function () {
      var idx = Number($(this).attr('data-idx'));
      if (idx >= 0 && idx < items.length - 1) {
        var tmp = items[idx + 1];
        items[idx + 1] = items[idx];
        items[idx] = tmp;
        renderFileList();
        if ($('#auto-update').prop('checked')) runOcr();
      }
    });

    $('#ocr-file-list').on('click', '.js-ocr-remove', function () {
      var idx = Number($(this).attr('data-idx'));
      if (idx >= 0 && idx < items.length) {
        if (items[idx].url) URL.revokeObjectURL(items[idx].url);
        items.splice(idx, 1);
        renderFileList();
        if ($('#auto-update').prop('checked')) runOcr();
      }
    });

    $('.js-pdf-option').on('change', function () {
      if ($('#auto-update').prop('checked') && items.length > 0) {
        runOcr();
      }
    });

    $('#ocr-output-filename').on('input change', function () {
      updateDownloadAndMetrics($('#ocr-output-text').val() || '', lastConfidence);
    });

    $('#ocr-output-text').on('input', function () {
      updateDownloadAndMetrics($(this).val() || '', lastConfidence);
    });

    $('#output').on('click', '#btn-copy-ocr-text', function () {
      var txt = $('#ocr-output-text').val() || '';
      if (!txt) return;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          if (window.showMessage) showMessage('Extracted text copied');
        });
      } else {
        $('#ocr-output-text').trigger('select');
        document.execCommand('copy');
        if (window.showMessage) showMessage('Extracted text copied');
      }
    });

    $('#output').on('click', '#btn-download-ocr-txt', function () {
      var txt = $('#ocr-output-text').val() || '';
      if (!txt) {
        if (window.showMessage) showMessage('No extracted text to download.', true);
        return;
      }
      var outFilename = ($('#ocr-output-filename').val() || 'extracted-text.txt').trim() || 'extracted-text.txt';
      if (!/\.(txt|md|log|csv|json)$/i.test(outFilename)) {
        outFilename += '.txt';
      }
      var bytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(txt)
        : stringToAsciiBytes(txt);
      triggerBlobDownload(bytes, outFilename, 'text/plain;charset=utf-8');
    });

    runOcr();
    return runOcr;
  }

  // ============================================================================
  // 5. IMAGE TO MERMAID DIAGRAM GENERATOR & CONTROLLER
  // ============================================================================
  var EDGE_LABEL_REGEX = /^(yes|no|ya|tidak|true|false|valid|invalid|success|fail|failed|error|ok|retry|next|approved|rejected|pass|timeout)$/i;
  var VALID_SHORT_WORDS = /^(no|ok|ya|id|db|ui|ai|qa|go|up|in|on|to|or|if|is)$/i;

  function sanitizeMermaidLabel(text) {
    var clean = String(text == null ? '' : text)
      .replace(/[\r\n]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/"/g, "'")
      .replace(/[<>]/g, '')
      .trim();
    return clean || 'Step';
  }

  function isLikelyOcrNoiseText(str) {
    var s = String(str == null ? '' : str).trim();
    if (!s) return true;
    var alnum = s.replace(/[^a-zA-Z0-9]/g, '');
    if (!alnum) return true;
    if (alnum.length === 1) return true;
    if (alnum.length === 2 && !VALID_SHORT_WORDS.test(alnum)) return true;
    return false;
  }

  function analyzeSequenceDiagramPixels(rgba, W, H) {
    if (!rgba || !W || !H || W < 40 || H < 40) {
      return { isSequenceDiagram: false };
    }

    var lumSum = 0;
    var sampleCount = 0;
    var stepY = Math.max(4, Math.floor(H / 24));
    var stepX = Math.max(4, Math.floor(W / 24));
    for (var sy = 6; sy < H - 6; sy += stepY) {
      for (var sx = 6; sx < W - 6; sx += stepX) {
        var sIdx = (sy * W + sx) * 4;
        lumSum += 0.299 * rgba[sIdx] + 0.587 * rgba[sIdx + 1] + 0.114 * rgba[sIdx + 2];
        sampleCount++;
      }
    }
    var avgBgLum = lumSum / Math.max(1, sampleCount);
    var isDarkBg = avgBgLum < 128;

    var ink = new Uint8Array(W * H);
    for (var p = 0; p < W * H; p++) {
      var lum = 0.299 * rgba[p * 4] + 0.587 * rgba[p * 4 + 1] + 0.114 * rgba[p * 4 + 2];
      if (isDarkBg ? (lum > avgBgLum + 44) : (lum < avgBgLum - 44)) {
        ink[p] = 1;
      }
    }

    // 1. Detect horizontal line segments
    var hSegs = [];
    for (var y = 6; y < H - 6; y++) {
      var runStart = -1;
      for (var x = 6; x < W - 6; x++) {
        if (ink[y * W + x]) {
          if (runStart === -1) runStart = x;
        } else if (runStart !== -1) {
          var len = x - runStart;
          if (len >= 38 && len < W * 0.88) {
            hSegs.push({ y: y, x0: runStart, x1: x - 1, len: len });
          }
          runStart = -1;
        }
      }
      if (runStart !== -1) {
        var endLen = (W - 6) - runStart;
        if (endLen >= 38 && endLen < W * 0.88) {
          hSegs.push({ y: y, x0: runStart, x1: W - 7, len: endLen });
        }
      }
    }

    var mergedH = [];
    for (var hs = 0; hs < hSegs.length; hs++) {
      var seg = hSegs[hs];
      var foundH = false;
      for (var mh = 0; mh < mergedH.length; mh++) {
        var ex = mergedH[mh];
        if (Math.abs(ex.y - seg.y) <= 2 && Math.abs(ex.x0 - seg.x0) <= 6 && Math.abs(ex.x1 - seg.x1) <= 6) {
          foundH = true;
          break;
        }
      }
      if (!foundH) mergedH.push({ y: seg.y, x0: seg.x0, x1: seg.x1, len: seg.len });
    }

    // 2. Detect closed rectangular boxes
    var allBoxes = [];
    for (var i = 0; i < mergedH.length; i++) {
      for (var j = i + 1; j < mergedH.length; j++) {
        var top = mergedH[i];
        var bot = mergedH[j];
        var dy = bot.y - top.y;
        if (dy >= 20 && dy <= 110 && Math.abs(top.x0 - bot.x0) <= 6 && Math.abs(top.x1 - bot.x1) <= 6 && top.len <= W * 0.45) {
          var leftInk = 0;
          var rightInk = 0;
          for (var by = top.y; by <= bot.y; by++) {
            if (ink[by * W + top.x0] || ink[by * W + top.x0 + 1] || ink[by * W + top.x0 - 1]) leftInk++;
            if (ink[by * W + top.x1] || ink[by * W + top.x1 + 1] || ink[by * W + top.x1 - 1]) rightInk++;
          }
          if (leftInk >= dy * 0.65 && rightInk >= dy * 0.65) {
            var bx0 = Math.min(top.x0, bot.x0);
            var bx1 = Math.max(top.x1, bot.x1);
            allBoxes.push({
              x0: bx0,
              y0: top.y,
              x1: bx1,
              y1: bot.y,
              w: bx1 - bx0,
              h: dy,
              cx: Math.round((bx0 + bx1) / 2),
              cy: Math.round((top.y + bot.y) / 2)
            });
            break;
          }
        }
      }
    }

    allBoxes.sort(function (a, b) { return a.y0 - b.y0; });
    var participantBoxes = [];
    if (allBoxes.length >= 2) {
      var topY = allBoxes[0].y0;
      var topH = allBoxes[0].h;
      for (var ab = 0; ab < allBoxes.length; ab++) {
        if (Math.abs(allBoxes[ab].y0 - topY) <= Math.max(20, topH * 0.5)) {
          participantBoxes.push(allBoxes[ab]);
        }
      }
      participantBoxes.sort(function (a, b) { return a.x0 - b.x0; });
    }

    var lifelineMatches = 0;
    for (var pbIdx = 0; pbIdx < participantBoxes.length; pbIdx++) {
      var pb = participantBoxes[pbIdx];
      var vHits = 0;
      var checkStart = pb.y1 + 4;
      var checkEnd = Math.min(H - 12, pb.y1 + Math.round((H - pb.y1) * 0.75));
      for (var cy = checkStart; cy <= checkEnd; cy++) {
        var hasColInk = false;
        for (var dx = -7; dx <= 7; dx++) {
          var cxCol = pb.cx + dx;
          if (cxCol >= 0 && cxCol < W && ink[cy * W + cxCol]) {
            hasColInk = true;
            break;
          }
        }
        if (hasColInk) vHits++;
      }
      if (checkEnd > checkStart && vHits >= (checkEnd - checkStart) * 0.25) {
        lifelineMatches++;
      }
    }

    var isSequenceDiagram = participantBoxes.length >= 2 && lifelineMatches >= Math.ceil(participantBoxes.length * 0.6);
    if (!isSequenceDiagram) {
      return {
        isSequenceDiagram: false,
        isDarkBg: isDarkBg,
        avgBgLum: avgBgLum,
        allBoxes: allBoxes
      };
    }

    var lifelines = participantBoxes.map(function (b) { return b.cx; });
    var minY = 0;
    for (var pi = 0; pi < participantBoxes.length; pi++) {
      if (participantBoxes[pi].y1 + 8 > minY) minY = participantBoxes[pi].y1 + 8;
    }

    // 3. Scan for horizontal arrows and self-loop arms below participantBoxes
    var rawArrows = [];
    var rawSelfArms = [];

    for (var ay = minY; ay < H - 12; ay++) {
      var intervalStates = [];
      for (var k = 0; k < lifelines.length - 1; k++) {
        var xStart = lifelines[k] + 10;
        var xEnd = lifelines[k + 1] - 10;
        var span = Math.max(1, xEnd - xStart);
        var inkCount = 0;
        var transitions = 0;
        var prev = 0;
        var maxGap = 0;
        var currGap = 0;
        for (var ax = xStart; ax <= xEnd; ax++) {
          var v = ink[ay * W + ax];
          if (v) {
            inkCount++;
            if (!prev) transitions++;
            if (currGap > maxGap) maxGap = currGap;
            currGap = 0;
          } else {
            currGap++;
          }
          prev = v;
        }
        if (currGap > maxGap) maxGap = currGap;
        var ratio = inkCount / span;
        if (ratio >= 0.84 && maxGap <= 6) {
          intervalStates.push('solid');
        } else if (ratio >= 0.35 && ratio <= 0.80 && transitions >= 8 && maxGap <= 16) {
          intervalStates.push('dashed');
        } else {
          intervalStates.push(null);
        }
      }

      var idxK = 0;
      while (idxK < intervalStates.length) {
        var st = intervalStates[idxK];
        if (!st) {
          idxK++;
          continue;
        }
        var endK = idxK;
        while (endK + 1 < intervalStates.length && intervalStates[endK + 1] === st) {
          endK++;
        }
        var leftLL = idxK;
        var rightLL = endK + 1;

        // Exclude outer frame border lines that continue outside [lifelines[leftLL], lifelines[rightLL]]
        var leftOverflow = 0;
        var rightOverflow = 0;
        var leftCheckStart = Math.max(2, lifelines[leftLL] - 26);
        var leftCheckEnd = Math.max(2, lifelines[leftLL] - 9);
        for (var lx = leftCheckStart; lx <= leftCheckEnd; lx++) {
          if (ink[ay * W + lx]) leftOverflow++;
        }
        var rightCheckStart = Math.min(W - 3, lifelines[rightLL] + 9);
        var rightCheckEnd = Math.min(W - 3, lifelines[rightLL] + 26);
        for (var rx = rightCheckStart; rx <= rightCheckEnd; rx++) {
          if (ink[ay * W + rx]) rightOverflow++;
        }

        if (leftOverflow <= 4 && rightOverflow <= 4) {
          var xLeftTip = lifelines[leftLL] + 6;
          var xRightTip = lifelines[rightLL] - 6;
          var leftWings = 0;
          var rightWings = 0;
          for (var wdy = -6; wdy <= 6; wdy++) {
            if (Math.abs(wdy) <= 1) continue;
            for (var wdx = 0; wdx <= 12; wdx++) {
              if (ink[(ay + wdy) * W + (xLeftTip + wdx)]) leftWings++;
              if (ink[(ay + wdy) * W + (xRightTip - wdx)]) rightWings++;
            }
          }
          var dir = rightWings >= leftWings ? 'right' : 'left';
          rawArrows.push({
            y: ay,
            style: st,
            fromIdx: dir === 'right' ? leftLL : rightLL,
            toIdx: dir === 'right' ? rightLL : leftLL,
            leftLL: leftLL,
            rightLL: rightLL
          });
        }
        idxK = endK + 1;
      }

      // Check self-loop horizontal arms
      for (var lp = 0; lp < lifelines.length; lp++) {
        var sx0 = lifelines[lp] + 6;
        var sx1 = Math.min(W - 8, lifelines[lp] + 42);
        var sRun = 0;
        var sMaxRun = 0;
        var lastInkX = sx0;
        for (var sxCol = sx0; sxCol <= sx1; sxCol++) {
          if (ink[ay * W + sxCol]) {
            sRun++;
            lastInkX = sxCol;
            if (sRun > sMaxRun) sMaxRun = sRun;
          } else {
            sRun = 0;
          }
        }
        var nextCheck = Math.min(W - 4, lastInkX + 14);
        var afterInk = 0;
        for (var ac = lastInkX + 2; ac <= nextCheck; ac++) {
          if (ink[ay * W + ac]) afterInk++;
        }
        if (sMaxRun >= 16 && afterInk <= 2) {
          rawSelfArms.push({ y: ay, llIdx: lp, rightX: lastInkX });
        }
      }
    }

    var horizArrows = [];
    for (var ha = 0; ha < rawArrows.length; ha++) {
      var cand = rawArrows[ha];
      var dup = false;
      for (var hd = 0; hd < horizArrows.length; hd++) {
        var existingArrow = horizArrows[hd];
        if (existingArrow.style === cand.style && existingArrow.leftLL === cand.leftLL && existingArrow.rightLL === cand.rightLL && Math.abs(existingArrow.y - cand.y) <= 6) {
          dup = true;
          break;
        }
      }
      if (!dup) horizArrows.push(cand);
    }

    var dedupArms = [];
    for (var da = 0; da < rawSelfArms.length; da++) {
      var arm = rawSelfArms[da];
      var armDup = false;
      for (var dd = 0; dd < dedupArms.length; dd++) {
        if (dedupArms[dd].llIdx === arm.llIdx && Math.abs(dedupArms[dd].y - arm.y) <= 5) {
          armDup = true;
          break;
        }
      }
      if (!armDup) dedupArms.push(arm);
    }

    var selfLoops = [];
    var usedArms = {};
    for (var s1 = 0; s1 < dedupArms.length; s1++) {
      if (usedArms[s1]) continue;
      for (var s2 = s1 + 1; s2 < dedupArms.length; s2++) {
        if (usedArms[s2]) continue;
        var a1 = dedupArms[s1];
        var a2 = dedupArms[s2];
        if (a1.llIdx !== a2.llIdx) continue;
        var sdy = a2.y - a1.y;
        if (sdy >= 18 && sdy <= 58 && Math.abs(a1.rightX - a2.rightX) <= 6) {
          var midRx = Math.round((a1.rightX + a2.rightX) / 2);
          var vInk = 0;
          for (var vy = a1.y; vy <= a2.y; vy++) {
            if (ink[vy * W + midRx] || ink[vy * W + midRx - 1] || ink[vy * W + midRx + 1]) vInk++;
          }
          if (vInk >= sdy * 0.72) {
            usedArms[s1] = true;
            usedArms[s2] = true;
            selfLoops.push({
              y: Math.round((a1.y + a2.y) / 2),
              yTop: a1.y,
              yBot: a2.y,
              rightX: midRx,
              style: 'self',
              fromIdx: a1.llIdx,
              toIdx: a1.llIdx,
              leftLL: a1.llIdx,
              rightLL: a1.llIdx
            });
            break;
          }
        }
      }
    }

    var allMessages = horizArrows.concat(selfLoops).sort(function (a, b) {
      return a.y - b.y;
    });

    for (var mIdx = 0; mIdx < allMessages.length; mIdx++) {
      var msg = allMessages[mIdx];
      if (msg.style === 'self') {
        var nextLLX = msg.fromIdx + 1 < lifelines.length ? (lifelines[msg.fromIdx + 1] - 12) : (W - 6);
        msg.labelRect = {
          x0: msg.rightX + 5,
          y0: Math.max(minY, msg.yTop - 4),
          x1: Math.min(W - 6, Math.min(nextLLX, msg.rightX + 165)),
          y1: Math.min(H - 6, msg.yBot + 4)
        };
      } else {
        msg.labelRect = {
          x0: lifelines[msg.leftLL] + 15,
          y0: Math.max(minY, msg.y - 23),
          x1: lifelines[msg.rightLL] - 15,
          y1: msg.y - 4
        };
      }
    }

    return {
      isSequenceDiagram: true,
      isDarkBg: isDarkBg,
      avgBgLum: avgBgLum,
      lifelines: lifelines,
      participants: participantBoxes.map(function (b, idx) {
        return {
          index: idx,
          cx: b.cx,
          boxRect: b,
          labelRect: {
            x0: b.x0 + 5,
            y0: b.y0 + 5,
            x1: b.x1 - 5,
            y1: b.y1 - 5
          }
        };
      }),
      messages: allMessages
    };
  }

  function buildSequenceOcrSheetData(rgba, W, H, seqAnalysis) {
    var scale = 3;
    var padX = 32;
    var rowGap = 32;
    var regions = [];

    for (var p = 0; p < seqAnalysis.participants.length; p++) {
      regions.push({
        kind: 'participant',
        index: p,
        rect: seqAnalysis.participants[p].labelRect
      });
    }
    for (var m = 0; m < seqAnalysis.messages.length; m++) {
      regions.push({
        kind: 'message',
        index: m,
        rect: seqAnalysis.messages[m].labelRect
      });
    }

    var isDarkBg = seqAnalysis.isDarkBg;
    var avgBgLum = seqAnalysis.avgBgLum;
    var lifelines = seqAnalysis.lifelines || [];
    var preparedCrops = [];
    var maxCropW = 80;
    var totalSheetH = rowGap;

    for (var idx = 0; idx < regions.length; idx++) {
      var reg = regions[idx];
      var rect = reg.rect;
      var rw = Math.max(4, rect.x1 - rect.x0 + 1);
      var rh = Math.max(4, rect.y1 - rect.y0 + 1);

      var fullGray = new Float32Array(rw * rh);
      var minInkX = rw, maxInkX = -1, minInkY = rh, maxInkY = -1;

      for (var cy = 0; cy < rh; cy++) {
        var srcY = Math.min(H - 1, Math.max(0, rect.y0 + cy));
        for (var cx = 0; cx < rw; cx++) {
          var srcX = Math.min(W - 1, Math.max(0, rect.x0 + cx));

          var isLifelineDash = false;
          for (var ll = 0; ll < lifelines.length; ll++) {
            if (Math.abs(srcX - lifelines[ll]) <= 2 && srcX > 1 && srcX < W - 2) {
              var pLeft = (srcY * W + (srcX - 1)) * 4;
              var pRight = (srcY * W + (srcX + 1)) * 4;
              var lumL = 0.299 * rgba[pLeft] + 0.587 * rgba[pLeft + 1] + 0.114 * rgba[pLeft + 2];
              var lumR = 0.299 * rgba[pRight] + 0.587 * rgba[pRight + 1] + 0.114 * rgba[pRight + 2];
              var inkL = isDarkBg ? (lumL > avgBgLum + 44) : (lumL < avgBgLum - 44);
              var inkR = isDarkBg ? (lumR > avgBgLum + 44) : (lumR < avgBgLum - 44);
              if (!inkL && !inkR) {
                isLifelineDash = true;
              }
            }
          }

          if (isLifelineDash) {
            fullGray[cy * rw + cx] = 255;
            continue;
          }

          var pIdx = (srcY * W + srcX) * 4;
          var lum = 0.299 * rgba[pIdx] + 0.587 * rgba[pIdx + 1] + 0.114 * rgba[pIdx + 2];
          var delta = isDarkBg ? Math.max(0, lum - avgBgLum) : Math.max(0, avgBgLum - lum);
          var g = 255;
          if (delta > 16) {
            g = Math.max(0, Math.min(255, Math.round(255 - delta * 1.55)));
          }
          fullGray[cy * rw + cx] = g;
          if (delta > 45) {
            if (cx < minInkX) minInkX = cx;
            if (cx > maxInkX) maxInkX = cx;
            if (cy < minInkY) minInkY = cy;
            if (cy > maxInkY) maxInkY = cy;
          }
        }
      }

      var tx0 = 0, ty0 = 0, tx1 = rw - 1, ty1 = rh - 1;
      if (maxInkX >= minInkX && maxInkY >= minInkY) {
        tx0 = Math.max(0, minInkX - 3);
        tx1 = Math.min(rw - 1, maxInkX + 3);
        ty0 = Math.max(0, minInkY - 2);
        ty1 = Math.min(rh - 1, maxInkY + 2);
      }

      var tw = Math.max(4, tx1 - tx0 + 1);
      var th = Math.max(4, ty1 - ty0 + 1);
      var trimmedGray = new Float32Array(tw * th);
      for (var ty = 0; ty < th; ty++) {
        for (var tx = 0; tx < tw; tx++) {
          trimmedGray[ty * tw + tx] = fullGray[(ty0 + ty) * rw + (tx0 + tx)];
        }
      }

      if (tw * scale > maxCropW) maxCropW = tw * scale;
      totalSheetH += th * scale + rowGap;

      preparedCrops.push({
        kind: reg.kind,
        index: reg.index,
        tw: tw,
        th: th,
        gray: trimmedGray
      });
    }

    var sheetW = maxCropW + padX * 2;
    var sheetH = Math.max(80, totalSheetH);
    var sheetRgba = new Uint8ClampedArray(sheetW * sheetH * 4);
    for (var fillIdx = 0; fillIdx < sheetRgba.length; fillIdx++) {
      sheetRgba[fillIdx] = 255;
    }

    var bands = [];
    var currY = Math.floor(rowGap / 2);

    for (var cIdx = 0; cIdx < preparedCrops.length; cIdx++) {
      var crop = preparedCrops[cIdx];
      var crw = crop.tw;
      var crh = crop.th;
      var cropGray = crop.gray;
      var dstW = crw * scale;
      var dstH = crh * scale;

      for (var dy = 0; dy < dstH; dy++) {
        var fy = (dy + 0.5) / scale - 0.5;
        var iy0 = Math.max(0, Math.min(crh - 1, Math.floor(fy)));
        var iy1 = Math.max(0, Math.min(crh - 1, iy0 + 1));
        var wy = fy - Math.floor(fy);
        if (fy < 0) wy = 0;

        for (var dx = 0; dx < dstW; dx++) {
          var fx = (dx + 0.5) / scale - 0.5;
          var ix0 = Math.max(0, Math.min(crw - 1, Math.floor(fx)));
          var ix1 = Math.max(0, Math.min(crw - 1, ix0 + 1));
          var wx = fx - Math.floor(fx);
          if (fx < 0) wx = 0;

          var v00 = cropGray[iy0 * crw + ix0];
          var v10 = cropGray[iy0 * crw + ix1];
          var v01 = cropGray[iy1 * crw + ix0];
          var v11 = cropGray[iy1 * crw + ix1];
          var topVal = v00 * (1 - wx) + v10 * wx;
          var botVal = v01 * (1 - wx) + v11 * wx;
          var interp = topVal * (1 - wy) + botVal * wy;

          var outG = interp < 175 ? Math.max(0, Math.round((interp / 175) * 90)) : 255;
          var outPos = ((currY + dy) * sheetW + (padX + dx)) * 4;
          sheetRgba[outPos] = outG;
          sheetRgba[outPos + 1] = outG;
          sheetRgba[outPos + 2] = outG;
          sheetRgba[outPos + 3] = 255;
        }
      }

      bands.push({
        kind: crop.kind,
        index: crop.index,
        y0: currY,
        y1: currY + dstH
      });

      currY += dstH + rowGap;
    }

    return {
      width: sheetW,
      height: sheetH,
      rgba: sheetRgba,
      bands: bands
    };
  }

  function mapOcrToSequenceBands(ocrData, bands) {
    var data = ocrData || {};
    var lines = Array.isArray(data.lines) ? data.lines : [];
    var bandTexts = bands.map(function () { return []; });

    if (lines.length > 0) {
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i] || {};
        var txt = cleanOcrSegmentText(ln.text);
        if (!txt) continue;
        var b = ln.bbox || {};
        var cy = ((Number(b.y0) || 0) + (Number(b.y1) || 0)) / 2;
        var bestBand = -1;
        var bestDist = Infinity;
        for (var k = 0; k < bands.length; k++) {
          var band = bands[k];
          if (cy >= band.y0 - 14 && cy <= band.y1 + 14) {
            var mid = (band.y0 + band.y1) / 2;
            var d = Math.abs(cy - mid);
            if (d < bestDist) {
              bestDist = d;
              bestBand = k;
            }
          }
        }
        if (bestBand !== -1) {
          bandTexts[bestBand].push({ x0: Number(b.x0) || 0, text: txt });
        }
      }
    } else if (data.text) {
      var rawLines = String(data.text).replace(/\r\n?/g, '\n').split('\n').map(cleanOcrSegmentText).filter(Boolean);
      for (var r = 0; r < Math.min(rawLines.length, bands.length); r++) {
        bandTexts[r].push({ x0: 0, text: rawLines[r] });
      }
    }

    return bandTexts.map(function (arr) {
      arr.sort(function (a, b) { return a.x0 - b.x0; });
      return arr.map(function (item) { return item.text; }).join(' ').trim();
    });
  }

  function buildSequenceMermaidFromAnalysis(seqAnalysis, bandTexts, options) {
    var opts = options || {};
    var pCount = seqAnalysis.participants.length;
    var mCount = seqAnalysis.messages.length;
    var outLines = ['sequenceDiagram'];
    var participantIds = [];
    var usedIds = {};

    for (var p = 0; p < pCount; p++) {
      var rawP = (bandTexts && bandTexts[p]) ? bandTexts[p] : ('Participant_' + (p + 1));
      var cleanP = sanitizeMermaidLabel(rawP).replace(/^[:;]\s+/, ':').replace(/^;/, ':');
      // Generate clean Mermaid identifier from participant name (e.g. ":brilink" -> "brilink")
      var baseId = cleanP.replace(/^:+/, '').replace(/[^a-zA-Z0-9_]/g, '');
      if (!baseId || /^[0-9]/.test(baseId)) {
        baseId = 'P' + (p + 1);
      }
      var finalId = baseId;
      var suffix = 2;
      while (usedIds[finalId]) {
        finalId = baseId + '_' + (suffix++);
      }
      usedIds[finalId] = true;
      participantIds.push(finalId);

      if (cleanP !== finalId) {
        outLines.push('  participant ' + finalId + ' as ' + cleanP);
      } else {
        outLines.push('  participant ' + finalId);
      }
    }

    for (var m = 0; m < mCount; m++) {
      var msg = seqAnalysis.messages[m];
      var fromId = participantIds[msg.fromIdx] || participantIds[0];
      var toId = participantIds[msg.toIdx] || participantIds[0];
      var rawMsg = (bandTexts && bandTexts[pCount + m]) ? bandTexts[pCount + m] : '';
      var cleanMsg = sanitizeMermaidLabel(rawMsg || (msg.style === 'dashed' ? 'response' : 'request'));
      var arrow = msg.style === 'dashed' ? '-->>' : '->>';
      outLines.push('  ' + fromId + arrow + toId + ': ' + cleanMsg);
    }

    return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
  }

  function cleanDiagramPixelsForOcr(rgba, W, H) {
    if (!rgba || !W || !H) return rgba;
    var lumSum = 0;
    var sampleCount = 0;
    var stepY = Math.max(4, Math.floor(H / 20));
    var stepX = Math.max(4, Math.floor(W / 20));
    for (var sy = 4; sy < H - 4; sy += stepY) {
      for (var sx = 4; sx < W - 4; sx += stepX) {
        var sIdx = (sy * W + sx) * 4;
        lumSum += 0.299 * rgba[sIdx] + 0.587 * rgba[sIdx + 1] + 0.114 * rgba[sIdx + 2];
        sampleCount++;
      }
    }
    var avgBgLum = lumSum / Math.max(1, sampleCount);
    var isDarkBg = avgBgLum < 128;

    // Normalize to dark ink on white background
    var gray = new Uint8Array(W * H);
    var ink = new Uint8Array(W * H);
    for (var i = 0; i < W * H; i++) {
      var lum = 0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2];
      var delta = isDarkBg ? Math.max(0, lum - avgBgLum) : Math.max(0, avgBgLum - lum);
      if (delta > 38) {
        ink[i] = 1;
        gray[i] = Math.max(0, Math.min(255, Math.round(255 - delta * 1.5)));
      } else {
        gray[i] = 255;
      }
    }

    var toErase = new Uint8Array(W * H);

    // Mark long horizontal lines (run >= 26px)
    for (var y = 0; y < H; y++) {
      var runStart = -1;
      for (var x = 0; x < W; x++) {
        if (ink[y * W + x]) {
          if (runStart === -1) runStart = x;
        } else if (runStart !== -1) {
          if (x - runStart >= 26) {
            for (var ex = runStart; ex < x; ex++) toErase[y * W + ex] = 1;
          }
          runStart = -1;
        }
      }
      if (runStart !== -1 && W - runStart >= 26) {
        for (var ex2 = runStart; ex2 < W; ex2++) toErase[y * W + ex2] = 1;
      }
    }

    // Mark long vertical lines (run >= 20px)
    for (var vx = 0; vx < W; vx++) {
      var vStart = -1;
      for (var vy = 0; vy < H; vy++) {
        if (ink[vy * W + vx]) {
          if (vStart === -1) vStart = vy;
        } else if (vStart !== -1) {
          if (vy - vStart >= 20) {
            for (var ey = vStart; ey < vy; ey++) toErase[ey * W + vx] = 1;
          }
          vStart = -1;
        }
      }
      if (vStart !== -1 && H - vStart >= 20) {
        for (var ey2 = vStart; ey2 < H; ey2++) toErase[ey2 * W + vx] = 1;
      }
    }

    for (var p = 0; p < W * H; p++) {
      var outVal = toErase[p] ? 255 : gray[p];
      rgba[p * 4] = outVal;
      rgba[p * 4 + 1] = outVal;
      rgba[p * 4 + 2] = outVal;
      rgba[p * 4 + 3] = 255;
    }
    return rgba;
  }

  function formatMermaidNodeDef(id, label, nodeStyle) {
    var style = String(nodeStyle || 'auto').toLowerCase();
    var safe = sanitizeMermaidLabel(label);

    if (style === 'rect') {
      return id + '["' + safe + '"]';
    }
    if (style === 'round') {
      return id + '("' + safe + '")';
    }

    if (/\?$/.test(safe) || /^(if|is|has|can|should|check|verify|valid|validate|apakah|cek|validasi)\b/i.test(safe)) {
      return id + '{"' + safe + '"}';
    }
    if (/^(start|end|begin|stop|finish|mulai|selesai|init|done|exit)\b/i.test(safe) && safe.length <= 24) {
      return id + '(["' + safe + '"])';
    }
    if (/\b(db|database|sql|mysql|postgres|mongodb|redis|storage|bucket|cache|table|tabel)\b/i.test(safe)) {
      return id + '[("' + safe + '")]';
    }
    if (/\b(queue|kafka|rabbitmq|topic|event|stream|webhook)\b/i.test(safe)) {
      return id + '[["' + safe + '"]]';
    }
    return id + '["' + safe + '"]';
  }

  function isDecisionNodeLabel(label) {
    var safe = sanitizeMermaidLabel(label);
    return /\?$/.test(safe) || /^(if|is|has|can|should|check|verify|valid|validate|apakah|cek|validasi)\b/i.test(safe);
  }

  function cleanOcrSegmentText(str) {
    var s = String(str == null ? '' : str)
      .replace(/^[\s|¦_~•·▪▸►▼▲\-–—=+*]+/, '')
      .replace(/[\s|¦_~•·▪▸►▼▲\-–—=+*]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    // Strip flanking vertical-bar single-character artifacts (e.g. "i request info kuota H")
    var flankMatch = s.match(/^[iIlH1|]\s+(.{4,}?)\s+[iIlH1|]$/);
    if (flankMatch) {
      s = flankMatch[1].trim();
    }
    return s;
  }

  function extractRawBoxesFromOcr(ocrData) {
    var data = ocrData || {};
    var rawBoxes = [];
    var lines = Array.isArray(data.lines) ? data.lines : [];

    if (lines.length > 0) {
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i] || {};
        var words = Array.isArray(ln.words) ? ln.words : [];

        if (words.length > 1) {
          var currentWords = [];
          for (var w = 0; w < words.length; w++) {
            var wd = words[w];
            var wText = cleanOcrSegmentText(wd && wd.text);
            if (!wText) continue;
            var wb = (wd && wd.bbox) || ln.bbox || { x0: 0, y0: i * 40, x1: 120, y1: i * 40 + 24 };
            if (currentWords.length > 0) {
              var prev = currentWords[currentWords.length - 1];
              var prevH = Math.max(12, prev.y1 - prev.y0);
              var gapX = wb.x0 - prev.x1;
              if (gapX > Math.max(48, prevH * 2.4)) {
                rawBoxes.push({
                  text: currentWords.map(function (x) { return x.text; }).join(' '),
                  x0: currentWords[0].x0,
                  y0: Math.min.apply(null, currentWords.map(function (x) { return x.y0; })),
                  x1: prev.x1,
                  y1: Math.max.apply(null, currentWords.map(function (x) { return x.y1; }))
                });
                currentWords = [];
              }
            }
            currentWords.push({
              text: wText,
              x0: Number(wb.x0) || 0,
              y0: Number(wb.y0) || 0,
              x1: Number(wb.x1) || 100,
              y1: Number(wb.y1) || 24
            });
          }
          if (currentWords.length > 0) {
            rawBoxes.push({
              text: currentWords.map(function (x) { return x.text; }).join(' '),
              x0: currentWords[0].x0,
              y0: Math.min.apply(null, currentWords.map(function (x) { return x.y0; })),
              x1: currentWords[currentWords.length - 1].x1,
              y1: Math.max.apply(null, currentWords.map(function (x) { return x.y1; }))
            });
          }
        } else {
          var lText = cleanOcrSegmentText(ln.text);
          if (!lText) continue;
          var b = ln.bbox || { x0: 0, y0: i * 45, x1: 160, y1: i * 45 + 24 };
          rawBoxes.push({
            text: lText,
            x0: Number(b.x0) || 0,
            y0: Number(b.y0) || (i * 45),
            x1: Number(b.x1) || 160,
            y1: Number(b.y1) || (i * 45 + 24)
          });
        }
      }
    } else if (data.text) {
      var textLines = String(data.text).replace(/\r\n?/g, '\n').split('\n');
      for (var t = 0; t < textLines.length; t++) {
        var cleaned = cleanOcrSegmentText(textLines[t]);
        if (!cleaned) continue;
        rawBoxes.push({
          text: cleaned,
          x0: 0,
          y0: t * 50,
          x1: 180,
          y1: t * 50 + 24
        });
      }
    }

    var expanded = [];
    for (var r = 0; r < rawBoxes.length; r++) {
      var rb = rawBoxes[r];
      if (/\s*(?:-->|->|==>|<-->|=>|→)\s*/.test(rb.text)) {
        var parts = rb.text.split(/\s*(?:-->|->|==>|<-->|=>|→)\s*/).map(cleanOcrSegmentText).filter(Boolean);
        if (parts.length > 1) {
          var stepW = Math.max(40, (rb.x1 - rb.x0) / parts.length);
          for (var p = 0; p < parts.length; p++) {
            expanded.push({
              text: parts[p],
              x0: rb.x0 + p * stepW,
              y0: rb.y0,
              x1: rb.x0 + (p + 1) * stepW - 5,
              y1: rb.y1,
              inlineChainGroup: r + 1
            });
          }
          continue;
        }
      }
      expanded.push(rb);
    }

    expanded = expanded.filter(function (item) {
      return item.text && item.text.length > 0 && !isLikelyOcrNoiseText(item.text) && /[a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u4E00-\u9FFF]/.test(item.text);
    });

    for (var k = 0; k < expanded.length; k++) {
      var box = expanded[k];
      box.w = Math.max(10, box.x1 - box.x0);
      box.h = Math.max(10, box.y1 - box.y0);
      box.cx = (box.x0 + box.x1) / 2;
      box.cy = (box.y0 + box.y1) / 2;
    }

    // Merge vertically close lines belonging to the same box
    expanded.sort(function (a, b) {
      return a.y0 !== b.y0 ? a.y0 - b.y0 : a.x0 - b.x0;
    });

    var merged = [];
    for (var m = 0; m < expanded.length; m++) {
      var curr = expanded[m];
      if (EDGE_LABEL_REGEX.test(curr.text) || curr.inlineChainGroup) {
        merged.push(curr);
        continue;
      }

      var didMerge = false;
      for (var prevIdx = merged.length - 1; prevIdx >= 0; prevIdx--) {
        var target = merged[prevIdx];
        if (EDGE_LABEL_REGEX.test(target.text) || target.inlineChainGroup) continue;
        var vGap = curr.y0 - target.y1;
        var avgH = (curr.h + target.h) / 2;
        var hDiff = Math.abs(curr.cx - target.cx);
        var maxW = Math.max(curr.w, target.w);
        if (vGap >= -avgH * 0.35 && vGap <= avgH * 0.72 && hDiff <= maxW * 0.55) {
          target.text = target.text + ' ' + curr.text;
          target.x0 = Math.min(target.x0, curr.x0);
          target.y0 = Math.min(target.y0, curr.y0);
          target.x1 = Math.max(target.x1, curr.x1);
          target.y1 = Math.max(target.y1, curr.y1);
          target.w = target.x1 - target.x0;
          target.h = target.y1 - target.y0;
          target.cx = (target.x0 + target.x1) / 2;
          target.cy = (target.y0 + target.y1) / 2;
          didMerge = true;
          break;
        }
      }
      if (!didMerge) {
        merged.push(curr);
      }
    }

    return merged;
  }

  function extractSpatialGraphFromOcr(ocrData, options) {
    var opts = options || {};
    var boxes = extractRawBoxesFromOcr(ocrData);
    if (boxes.length === 0) {
      return {
        direction: opts.direction && opts.direction !== 'auto' ? opts.direction : 'TD',
        nodes: [],
        edges: [],
        ranks: []
      };
    }

    var edgeLabels = [];
    var nodeBoxes = [];
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (boxes.length > 2 && EDGE_LABEL_REGEX.test(b.text)) {
        edgeLabels.push(b);
      } else {
        nodeBoxes.push(b);
      }
    }

    if (nodeBoxes.length === 0) {
      nodeBoxes = boxes;
      edgeLabels = [];
    }

    // Determine layout orientation (TD vs LR)
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var totalH = 0, totalW = 0;
    for (var j = 0; j < nodeBoxes.length; j++) {
      var nb = nodeBoxes[j];
      if (nb.cx < minX) minX = nb.cx;
      if (nb.cx > maxX) maxX = nb.cx;
      if (nb.cy < minY) minY = nb.cy;
      if (nb.cy > maxY) maxY = nb.cy;
      totalH += nb.h;
      totalW += nb.w;
    }
    var avgH = totalH / nodeBoxes.length;
    var avgW = totalW / nodeBoxes.length;
    var spanX = Math.max(1, maxX - minX);
    var spanY = Math.max(1, maxY - minY);

    var dir = String(opts.direction || 'auto').toUpperCase();
    if (dir === 'AUTO') {
      dir = (spanX > spanY * 1.75 && spanY <= avgH * 2.2) ? 'LR' : 'TD';
    }

    var isHorizontal = dir === 'LR' || dir === 'RL';
    nodeBoxes.sort(function (a, b) {
      if (isHorizontal) {
        return Math.abs(a.cx - b.cx) > avgW * 0.45 ? a.cx - b.cx : a.cy - b.cy;
      }
      return Math.abs(a.cy - b.cy) > avgH * 0.85 ? a.cy - b.cy : a.cx - b.cx;
    });

    // Cluster into topological ranks
    var ranks = [];
    var rankThreshold = isHorizontal ? Math.max(45, avgW * 0.65) : Math.max(26, avgH * 0.95);

    for (var n = 0; n < nodeBoxes.length; n++) {
      var item = nodeBoxes[n];
      var placed = false;
      if (ranks.length > 0) {
        var lastRank = ranks[ranks.length - 1];
        var refCoord = isHorizontal ? lastRank.avgCoord : lastRank.avgCoord;
        var itemCoord = isHorizontal ? item.cx : item.cy;
        if (Math.abs(itemCoord - refCoord) <= rankThreshold) {
          lastRank.items.push(item);
          var sumC = 0;
          for (var c = 0; c < lastRank.items.length; c++) {
            sumC += isHorizontal ? lastRank.items[c].cx : lastRank.items[c].cy;
          }
          lastRank.avgCoord = sumC / lastRank.items.length;
          placed = true;
        }
      }
      if (!placed) {
        ranks.push({
          avgCoord: isHorizontal ? item.cx : item.cy,
          items: [item]
        });
      }
    }

    // Sort items within each rank along secondary axis & assign IDs
    var nodes = [];
    var rankNodes = [];
    var nodeCounter = 1;
    for (var rIdx = 0; rIdx < ranks.length; rIdx++) {
      var rItems = ranks[rIdx].items;
      rItems.sort(function (a, b) {
        return isHorizontal ? (a.cy - b.cy) : (a.cx - b.cx);
      });
      var currentRankNodes = [];
      for (var mIdx = 0; mIdx < rItems.length; mIdx++) {
        var raw = rItems[mIdx];
        var nodeObj = {
          id: 'N' + (nodeCounter++),
          label: sanitizeMermaidLabel(raw.text),
          cx: raw.cx,
          cy: raw.cy,
          w: raw.w,
          h: raw.h,
          rank: rIdx,
          inlineChainGroup: raw.inlineChainGroup || 0
        };
        nodes.push(nodeObj);
        currentRankNodes.push(nodeObj);
      }
      rankNodes.push(currentRankNodes);
    }

    function findEdgeLabelBetween(u, v, fallbackIndex, isDecisionBranch) {
      var midX = (u.cx + v.cx) / 2;
      var midY = (u.cy + v.cy) / 2;
      var maxDist = Math.hypot(v.cx - u.cx, v.cy - u.cy) * 0.65 + 40;
      var bestIdx = -1;
      var bestDist = Infinity;

      for (var e = 0; e < edgeLabels.length; e++) {
        if (edgeLabels[e]._used) continue;
        var d = Math.hypot(edgeLabels[e].cx - midX, edgeLabels[e].cy - midY);
        if (d <= maxDist && d < bestDist) {
          bestDist = d;
          bestIdx = e;
        }
      }
      if (bestIdx !== -1) {
        edgeLabels[bestIdx]._used = true;
        return sanitizeMermaidLabel(edgeLabels[bestIdx].text);
      }
      if (isDecisionBranch) {
        return fallbackIndex === 0 ? 'Yes' : (fallbackIndex === 1 ? 'No' : '');
      }
      return '';
    }

    // Build edges across ranks and within inline chains
    var edges = [];
    var seenEdge = {};
    function addEdge(fromNode, toNode, label) {
      if (!fromNode || !toNode || fromNode.id === toNode.id) return;
      var key = fromNode.id + '->' + toNode.id;
      if (seenEdge[key]) return;
      seenEdge[key] = true;
      edges.push({
        from: fromNode.id,
        to: toNode.id,
        label: label || ''
      });
    }

    // First connect any inline arrow chains on the same rank
    for (var rk = 0; rk < rankNodes.length; rk++) {
      var rList = rankNodes[rk];
      if (rList.length > 1) {
        var allSameInline = true;
        for (var q = 1; q < rList.length; q++) {
          if (!rList[q].inlineChainGroup || rList[q].inlineChainGroup !== rList[q - 1].inlineChainGroup) {
            allSameInline = false;
            break;
          }
        }
        if (allSameInline) {
          for (var s = 0; s < rList.length - 1; s++) {
            addEdge(rList[s], rList[s + 1], '');
          }
          rList._isInlineChain = true;
        }
      }
    }

    for (var layer = 0; layer < rankNodes.length - 1; layer++) {
      var currRank = rankNodes[layer];
      var nextRank = rankNodes[layer + 1];

      var effCurr = currRank._isInlineChain ? [currRank[currRank.length - 1]] : currRank;
      var effNext = nextRank._isInlineChain ? [nextRank[0]] : nextRank;

      if (effCurr.length === 1 && effNext.length === 1) {
        var lblSingle = findEdgeLabelBetween(effCurr[0], effNext[0], 0, false);
        addEdge(effCurr[0], effNext[0], lblSingle);
      } else if (effCurr.length === 1 && effNext.length > 1) {
        var parentNode = effCurr[0];
        var isDec = isDecisionNodeLabel(parentNode.label);
        for (var bIdx = 0; bIdx < effNext.length; bIdx++) {
          var bLbl = findEdgeLabelBetween(parentNode, effNext[bIdx], bIdx, isDec);
          addEdge(parentNode, effNext[bIdx], bLbl);
        }
      } else if (effCurr.length > 1 && effNext.length === 1) {
        var targetNode = effNext[0];
        for (var cIdx = 0; cIdx < effCurr.length; cIdx++) {
          var cLbl = findEdgeLabelBetween(effCurr[cIdx], targetNode, cIdx, false);
          addEdge(effCurr[cIdx], targetNode, cLbl);
        }
      } else {
        // Multi-to-multi: match each node in effCurr to nearest node in effNext along secondary axis
        var usedNext = {};
        for (var uIdx = 0; uIdx < effCurr.length; uIdx++) {
          var uNode = effCurr[uIdx];
          var bestV = effNext[0];
          var minCoordDiff = Infinity;
          for (var vIdx = 0; vIdx < effNext.length; vIdx++) {
            var vNode = effNext[vIdx];
            var diff = isHorizontal ? Math.abs(uNode.cy - vNode.cy) : Math.abs(uNode.cx - vNode.cx);
            if (diff < minCoordDiff) {
              minCoordDiff = diff;
              bestV = vNode;
            }
          }
          usedNext[bestV.id] = true;
          addEdge(uNode, bestV, findEdgeLabelBetween(uNode, bestV, uIdx, false));
        }
        // Ensure no node in effNext is left disconnected
        for (var vn = 0; vn < effNext.length; vn++) {
          var candV = effNext[vn];
          if (!usedNext[candV.id]) {
            var bestU = effCurr[0];
            var bestUDiff = Infinity;
            for (var un = 0; un < effCurr.length; un++) {
              var uCand = effCurr[un];
              var uDiff = isHorizontal ? Math.abs(uCand.cy - candV.cy) : Math.abs(uCand.cx - candV.cx);
              if (uDiff < bestUDiff) {
                bestUDiff = uDiff;
                bestU = uCand;
              }
            }
            addEdge(bestU, candV, findEdgeLabelBetween(bestU, candV, vn, false));
          }
        }
      }
    }

    return {
      direction: dir,
      nodes: nodes,
      edges: edges,
      ranks: rankNodes
    };
  }

  function wrapMermaidCode(code, outputFormat) {
    var trimmed = String(code == null ? '' : code).trim();
    if (!trimmed) return '';
    if (String(outputFormat || 'raw').toLowerCase() === 'markdown') {
      return '```mermaid\n' + trimmed + '\n```';
    }
    return trimmed;
  }

  function unwrapMermaidCode(code) {
    return String(code == null ? '' : code)
      .replace(/^```(?:mermaid)?\s*\n?/i, '')
      .replace(/\n?```\s*$/i, '')
      .trim();
  }

  function buildMermaidFromOcrData(ocrData, options) {
    var opts = options || {};
    var rawText = String((ocrData && ocrData.text) || '').trim();

    // Check if the image itself was already a screenshot of raw Mermaid code
    if (/^(flowchart|graph|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|mindmap|gantt|pie)\b/m.test(rawText)) {
      var cleanedRaw = unwrapMermaidCode(rawText);
      return wrapMermaidCode(cleanedRaw, opts.outputFormat);
    }

    var graph = extractSpatialGraphFromOcr(ocrData, opts);
    var nodes = graph.nodes;
    var edges = graph.edges;
    var ranks = graph.ranks;

    if (nodes.length === 0) {
      return '';
    }

    var diagramType = String(opts.diagramType || 'flowchart').toLowerCase();
    var nodeStyle = String(opts.nodeStyle || 'auto').toLowerCase();
    var outLines = [];

    if (diagramType === 'sequence') {
      outLines.push('sequenceDiagram');
      var actors = [];
      var msgNodes = [];

      if (ranks.length >= 2 && ranks[0].length >= 2) {
        actors = ranks[0];
        for (var sr = 1; sr < ranks.length; sr++) {
          for (var sm = 0; sm < ranks[sr].length; sm++) {
            msgNodes.push(ranks[sr][sm]);
          }
        }
      } else if (nodes.length >= 2) {
        actors = [nodes[0], nodes[1]];
        msgNodes = nodes.slice(2);
      } else {
        actors = [
          { id: 'P1', label: 'Client', cx: 0 },
          { id: 'P2', label: 'Server', cx: 200 }
        ];
        msgNodes = nodes;
      }

      for (var a = 0; a < actors.length; a++) {
        outLines.push('  participant ' + actors[a].id + ' as "' + sanitizeMermaidLabel(actors[a].label) + '"');
      }

      if (msgNodes.length === 0 && actors.length >= 2) {
        for (var ai = 0; ai < actors.length - 1; ai++) {
          outLines.push('  ' + actors[ai].id + '->>' + actors[ai + 1].id + ': Request');
        }
      } else {
        for (var mi = 0; mi < msgNodes.length; mi++) {
          var mNode = msgNodes[mi];
          var colonMatch = mNode.label.match(/^([^:]{2,25}):\s*(.+)$/);
          var fromActor = actors[mi % actors.length];
          var toActor = actors[(mi + 1) % actors.length];

          if (actors.length >= 2 && typeof mNode.cx === 'number') {
            var sortedByDist = actors.slice().sort(function (x, y) {
              return Math.abs(x.cx - mNode.cx) - Math.abs(y.cx - mNode.cx);
            });
            fromActor = sortedByDist[0];
            toActor = sortedByDist[1] || actors[(mi + 1) % actors.length];
            if (fromActor.cx > toActor.cx && mi % 2 === 0) {
              var tmpA = fromActor;
              fromActor = toActor;
              toActor = tmpA;
            }
          }

          var msgText = colonMatch ? colonMatch[2] : mNode.label;
          var arrow = (mi % 2 === 1 && /^(200|ok|response|return|result|success|error)/i.test(msgText)) ? '-->>' : '->>';
          outLines.push('  ' + fromActor.id + arrow + toActor.id + ': ' + sanitizeMermaidLabel(msgText));
        }
      }
      return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
    }

    if (diagramType === 'state') {
      outLines.push('stateDiagram-v2');
      for (var st = 0; st < nodes.length; st++) {
        outLines.push('  state "' + sanitizeMermaidLabel(nodes[st].label) + '" as ' + nodes[st].id);
      }
      if (nodes.length > 0) {
        outLines.push('  [*] --> ' + nodes[0].id);
      }
      for (var se = 0; se < edges.length; se++) {
        var sEdge = edges[se];
        var sLabel = sEdge.label ? (' : ' + sanitizeMermaidLabel(sEdge.label)) : '';
        outLines.push('  ' + sEdge.from + ' --> ' + sEdge.to + sLabel);
      }
      if (nodes.length > 1) {
        outLines.push('  ' + nodes[nodes.length - 1].id + ' --> [*]');
      }
      return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
    }

    if (diagramType === 'mindmap') {
      outLines.push('mindmap');
      var rootLabel = sanitizeMermaidLabel(nodes[0].label);
      outLines.push('  root(("' + rootLabel + '"))');
      if (ranks.length <= 1) {
        for (var mn = 1; mn < nodes.length; mn++) {
          outLines.push('    "' + sanitizeMermaidLabel(nodes[mn].label) + '"');
        }
      } else {
        var startRank = ranks[0].length === 1 ? 1 : 0;
        for (var mr = startRank; mr < ranks.length; mr++) {
          var indent = mr === startRank ? '    ' : '      ';
          for (var mk = 0; mk < ranks[mr].length; mk++) {
            if (mr === 0 && mk === 0) continue;
            outLines.push(indent + '"' + sanitizeMermaidLabel(ranks[mr][mk].label) + '"');
          }
        }
      }
      return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
    }

    if (diagramType === 'class') {
      outLines.push('classDiagram');
      for (var cl = 0; cl < nodes.length; cl++) {
        var cName = 'Class_' + nodes[cl].id;
        outLines.push('  class ' + cName + '["' + sanitizeMermaidLabel(nodes[cl].label) + '"]');
      }
      for (var ce = 0; ce < edges.length; ce++) {
        var cEdge = edges[ce];
        var cLbl = cEdge.label ? (' : ' + sanitizeMermaidLabel(cEdge.label)) : '';
        outLines.push('  Class_' + cEdge.from + ' --> Class_' + cEdge.to + cLbl);
      }
      return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
    }

    // Default: Flowchart (TD, LR, BT, RL)
    var flowDir = graph.direction || 'TD';
    outLines.push('flowchart ' + flowDir);
    for (var fn = 0; fn < nodes.length; fn++) {
      outLines.push('  ' + formatMermaidNodeDef(nodes[fn].id, nodes[fn].label, nodeStyle));
    }
    for (var fe = 0; fe < edges.length; fe++) {
      var fEdge = edges[fe];
      if (fEdge.label) {
        outLines.push('  ' + fEdge.from + ' -->|"' + sanitizeMermaidLabel(fEdge.label) + '"| ' + fEdge.to);
      } else {
        outLines.push('  ' + fEdge.from + ' --> ' + fEdge.to);
      }
    }

    return wrapMermaidCode(outLines.join('\n'), opts.outputFormat);
  }

  function initImageToMermaid() {
    var sourceItem = null;
    var lastOcrData = null;
    var lastOcrKey = '';
    var jobIdCounter = 0;
    var previewRenderCounter = 0;
    var lastSvgMarkup = '';
    var activeWorker = null;
    var activeWorkerLang = null;
    var activeLogger = null;

    var savedApiKey = '';
    try {
      savedApiKey = localStorage.getItem('OT_MERMAID_VISION_KEY') || '';
    } catch (e) {}
    if (savedApiKey && $('#mermaid-api-key').length) {
      $('#mermaid-api-key').val(savedApiKey);
    }

    function buildPreprocessedCanvas(item, preprocessMode, useDiagramCleanup) {
      var rot = ((item.rotation % 360) + 360) % 360;
      var swap = rot === 90 || rot === 270;
      var baseW = swap ? item.height : item.width;
      var baseH = swap ? item.width : item.height;
      var upscale = (useDiagramCleanup && baseH < 650) ? 2 : 1;
      var w = Math.max(1, baseW * upscale);
      var h = Math.max(1, baseH * upscale);

      var canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.save();
      ctx.translate(canvas.width / 2, canvas.height / 2);
      if (rot !== 0) {
        ctx.rotate((rot * Math.PI) / 180);
      }
      ctx.drawImage(item.img, (-item.width * upscale) / 2, (-item.height * upscale) / 2, item.width * upscale, item.height * upscale);
      ctx.restore();

      var imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (preprocessMode && preprocessMode !== 'none') {
        preprocessOcrPixels(imgData.data, preprocessMode);
        ctx.putImageData(imgData, 0, 0);
      } else if (useDiagramCleanup) {
        cleanDiagramPixelsForOcr(imgData.data, canvas.width, canvas.height);
        ctx.putImageData(imgData, 0, 0);
      }
      return canvas;
    }

    function recognizeWithTesseract(canvas, lang, onProgress) {
      if (!window.Tesseract) {
        return Promise.reject(new Error('Tesseract.js OCR engine is not loaded yet.'));
      }
      activeLogger = onProgress;

      if (activeWorker && activeWorkerLang === lang && typeof activeWorker.recognize === 'function') {
        return activeWorker.recognize(canvas);
      }

      var cleanup = Promise.resolve();
      if (activeWorker && typeof activeWorker.terminate === 'function') {
        var old = activeWorker;
        activeWorker = null;
        activeWorkerLang = null;
        cleanup = Promise.resolve(old.terminate()).catch(function () {});
      }

      return cleanup.then(function () {
        if (typeof window.Tesseract.createWorker === 'function') {
          return window.Tesseract.createWorker(lang, 1, {
            logger: function (m) {
              if (activeLogger) activeLogger(m);
            }
          }).then(function (worker) {
            if (worker && typeof worker.recognize === 'function') {
              activeWorker = worker;
              activeWorkerLang = lang;
              return worker.recognize(canvas);
            }
            return window.Tesseract.recognize(canvas, lang, {
              logger: function (m) {
                if (activeLogger) activeLogger(m);
              }
            });
          }).catch(function () {
            return window.Tesseract.recognize(canvas, lang, {
              logger: function (m) {
                if (activeLogger) activeLogger(m);
              }
            });
          });
        }
        return window.Tesseract.recognize(canvas, lang, {
          logger: function (m) {
            if (activeLogger) activeLogger(m);
          }
        });
      });
    }

    function callVisionApi(canvas, engine, apiKey, diagramType, direction) {
      var dataUrl = canvas.toDataURL('image/png');
      var base64 = dataUrl.split(',')[1];
      var typeInstruction = diagramType === 'sequence'
        ? 'Use sequenceDiagram syntax.'
        : (diagramType === 'state'
          ? 'Use stateDiagram-v2 syntax.'
          : (diagramType === 'mindmap'
            ? 'Use mindmap syntax.'
            : (diagramType === 'class'
              ? 'Use classDiagram syntax.'
              : ('Use flowchart ' + (direction === 'auto' ? 'TD (or LR if horizontal)' : direction) + ' syntax.'))));

      var promptText =
        'Convert this diagram image into valid Mermaid.js code. ' +
        typeInstruction + ' ' +
        'Always quote node labels containing special characters or parentheses (for example N1["Label (Info)"]). ' +
        'Return ONLY the raw Mermaid code without markdown code fences or extra explanation.';

      if (engine === 'gemini') {
        var geminiUrl = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=' + encodeURIComponent(apiKey);
        return fetch(geminiUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{
              parts: [
                { text: promptText },
                { inline_data: { mime_type: 'image/png', data: base64 } }
              ]
            }]
          })
        }).then(function (res) {
          if (!res.ok) throw new Error('Gemini API returned HTTP ' + res.status);
          return res.json();
        }).then(function (json) {
          var text = json &&
            json.candidates &&
            json.candidates[0] &&
            json.candidates[0].content &&
            json.candidates[0].content.parts &&
            json.candidates[0].content.parts[0] &&
            json.candidates[0].content.parts[0].text;
          if (!text) throw new Error('Empty response from Gemini Vision API.');
          return unwrapMermaidCode(text);
        });
      }

      // OpenAI Vision API
      return fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + apiKey
        },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }],
          temperature: 0.1
        })
      }).then(function (res) {
        if (!res.ok) throw new Error('OpenAI API returned HTTP ' + res.status);
        return res.json();
      }).then(function (json) {
        var text = json &&
          json.choices &&
          json.choices[0] &&
          json.choices[0].message &&
          json.choices[0].message.content;
        if (!text) throw new Error('Empty response from OpenAI Vision API.');
        return unwrapMermaidCode(text);
      });
    }

    function renderMermaidLivePreview(codeText) {
      var $previewBody = $('#mermaid-preview-body');
      var raw = unwrapMermaidCode(codeText);
      if (!raw) {
        lastSvgMarkup = '';
        $previewBody.html('<span style="color:#64748b;font-size:13px">Live diagram preview will appear here once Mermaid code is generated.</span>');
        return;
      }

      if (!window.mermaid) {
        $previewBody.html('<span style="color:#64748b;font-size:13px">Loading Mermaid preview renderer...</span>');
        return;
      }

      try {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: 'default',
          securityLevel: 'loose',
          flowchart: { htmlLabels: true, curve: 'basis' }
        });
      } catch (e) {}

      var renderId = 'mermaid-live-svg-' + (++previewRenderCounter);
      try {
        var renderResult = window.mermaid.render(renderId, raw);
        if (renderResult && typeof renderResult.then === 'function') {
          renderResult.then(function (out) {
            var svg = (out && out.svg) ? out.svg : String(out || '');
            lastSvgMarkup = svg;
            $previewBody.html(svg);
          }).catch(function (err) {
            lastSvgMarkup = '';
            $previewBody.html('<div class="mermaid-error-box">Mermaid Syntax Warning:\n' + escapeHtml(err && err.message ? err.message : String(err)) + '</div>');
          });
        } else if (typeof renderResult === 'string') {
          lastSvgMarkup = renderResult;
          $previewBody.html(renderResult);
        }
      } catch (err) {
        lastSvgMarkup = '';
        $previewBody.html('<div class="mermaid-error-box">Mermaid Syntax Warning:\n' + escapeHtml(err && err.message ? err.message : String(err)) + '</div>');
      }
    }

    function updateOutputs(codeText, nodeCount, edgeCount) {
      var outFormat = $('#mermaid-output-format').val() || 'raw';
      var defaultExt = outFormat === 'markdown' ? '.md' : '.mmd';
      var outFilename = ($('#mermaid-output-filename').val() || ('diagram' + defaultExt)).trim() || ('diagram' + defaultExt);

      if (codeText && codeText.length > 0) {
        var bytes = typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(codeText)
          : stringToAsciiBytes(codeText);
        if (window.ot && ot.setBlobDownload) {
          ot.setBlobDownload({
            filename: outFilename,
            content: bytes,
            type: 'text/plain;charset=utf-8'
          });
        }
      } else if (window.ot && ot.clearDownload) {
        ot.clearDownload();
      }

      var metrics = computeTextMetrics(codeText);
      var badges = '';
      if (typeof nodeCount === 'number') {
        badges += '<span class="ocr-metric-badge">Nodes: <strong>' + nodeCount + '</strong></span>';
      }
      if (typeof edgeCount === 'number') {
        badges += '<span class="ocr-metric-badge">Connections: <strong>' + edgeCount + '</strong></span>';
      }
      badges += '<span class="ocr-metric-badge">Lines: <strong>' + metrics.lines + '</strong></span>';
      $('#mermaid-metrics-row').html(badges);

      renderMermaidLivePreview(codeText);
    }

    function renderSourceCard() {
      var $list = $('#mermaid-file-list');
      var $info = $('#mermaid-file-info');
      if (!sourceItem) {
        $info.text('No diagram image selected');
        $list.empty();
        return;
      }

      var rotInfo = sourceItem.rotation ? ' · Rotated ' + sourceItem.rotation + '°' : '';
      $info.text(sourceItem.name + ' (' + sourceItem.width + ' × ' + sourceItem.height + ' px)');
      var html = '<div class="pdf-file-item">';
      html += '<span class="pdf-file-index">1</span>';
      html += '<img class="pdf-file-thumb" src="' + sourceItem.url + '" alt="' + escapeHtml(sourceItem.name) + '" style="transform:rotate(' + (sourceItem.rotation || 0) + 'deg)">';
      html += '<div class="pdf-file-meta">';
      html += '<div class="pdf-file-name">' + escapeHtml(sourceItem.name) + '</div>';
      html += '<div class="pdf-file-details">' + sourceItem.width + ' × ' + sourceItem.height + ' px · ' + formatBytes(sourceItem.size) + rotInfo + '</div>';
      html += '</div>';
      html += '<div class="pdf-file-actions">';
      html += '<button type="button" class="pdf-icon-btn" id="btn-mermaid-rot-left" title="Rotate Left 90°">↶</button>';
      html += '<button type="button" class="pdf-icon-btn" id="btn-mermaid-rot-right" title="Rotate Right 90°">↷</button>';
      html += '<button type="button" class="pdf-icon-btn danger" id="btn-mermaid-remove" title="Remove">×</button>';
      html += '</div>';
      html += '</div>';
      $list.html(html);
    }

    function applyGraphConversionFromCachedOcr() {
      if (!lastOcrData) return;
      var rawDiagramType = $('#mermaid-diagram-type').val() || 'auto';
      var opts = {
        diagramType: rawDiagramType === 'auto' ? 'flowchart' : rawDiagramType,
        direction: $('#mermaid-direction').val() || 'auto',
        nodeStyle: $('#mermaid-node-style').val() || 'auto',
        outputFormat: $('#mermaid-output-format').val() || 'raw'
      };

      if (lastOcrData._seqAnalysis && (rawDiagramType === 'auto' || rawDiagramType === 'sequence')) {
        var seqCode = buildSequenceMermaidFromAnalysis(lastOcrData._seqAnalysis, lastOcrData._bandTexts, opts);
        $('#mermaid-output-code').val(seqCode);
        var pCount = lastOcrData._seqAnalysis.participants.length;
        var mCount = lastOcrData._seqAnalysis.messages.length;
        var seqStatus = 'Sequence Diagram Ready · ' + pCount + ' participants & ' + mCount + ' messages detected';
        $('#mermaid-status-wrap').html(
          '<div class="pdf-status-bar">' +
          '<div class="pdf-status-header">' +
          '<div class="pdf-status-text">' + escapeHtml(seqStatus) + '</div>' +
          '<div class="pdf-toolbar-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-raw">Copy Mermaid Code</button>' +
          '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-md">Copy ```mermaid</button>' +
          '<button type="button" class="btn btn-execute btn-sm" id="btn-download-mermaid-code">Download Code</button>' +
          '</div>' +
          '</div>' +
          '<div class="ocr-metrics-row" id="mermaid-metrics-row"></div>' +
          '</div>'
        );
        updateOutputs(seqCode, pCount, mCount);
        return;
      }

      var graph = extractSpatialGraphFromOcr(lastOcrData, opts);
      var code = buildMermaidFromOcrData(lastOcrData, opts);
      $('#mermaid-output-code').val(code);

      var statusMsg = code
        ? ('Mermaid Diagram Ready · ' + graph.nodes.length + ' nodes & ' + graph.edges.length + ' connections detected')
        : 'No text nodes detected in the image. Try adjusting Image Pre-processing.';

      $('#mermaid-status-wrap').html(
        '<div class="pdf-status-bar">' +
        '<div class="pdf-status-header">' +
        '<div class="pdf-status-text">' + escapeHtml(statusMsg) + '</div>' +
        '<div class="pdf-toolbar-actions">' +
        '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-raw">Copy Mermaid Code</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-md">Copy ```mermaid</button>' +
        '<button type="button" class="btn btn-execute btn-sm" id="btn-download-mermaid-code">Download Code</button>' +
        '</div>' +
        '</div>' +
        '<div class="ocr-metrics-row" id="mermaid-metrics-row"></div>' +
        '</div>'
      );

      updateOutputs(code, graph.nodes.length, graph.edges.length);
    }

    function runImageToMermaid(forceReOcr) {
      var $statusWrap = $('#mermaid-status-wrap');
      var $textarea = $('#mermaid-output-code');

      if (!sourceItem) {
        jobIdCounter++;
        $statusWrap.html(
          '<div class="pdf-status-bar"><div class="pdf-status-header">' +
          '<div class="pdf-status-text">Drop, select, or paste (Ctrl+V) a diagram image or flowchart screenshot to generate Mermaid code.</div>' +
          '</div></div>'
        );
        if (!$textarea.val()) {
          renderMermaidLivePreview('');
        }
        return;
      }

      var engine = $('#mermaid-engine').val() || 'local';
      var lang = $('#mermaid-lang').val() || 'eng';
      var preprocessMode = $('#mermaid-preprocess').val() || 'none';
      var diagramType = $('#mermaid-diagram-type').val() || 'auto';
      var direction = $('#mermaid-direction').val() || 'auto';
      var outputFormat = $('#mermaid-output-format').val() || 'raw';
      var modeKey = (diagramType === 'auto' || diagramType === 'sequence') ? 'seq-aware' : 'flow';
      var currentOcrKey = [sourceItem.name, sourceItem.size, sourceItem.rotation, lang, preprocessMode, modeKey].join('|');

      // If using local engine and OCR data for same image/lang/preprocess is already cached, rebuild Mermaid instantaneously
      if (engine === 'local' && !forceReOcr && lastOcrData && lastOcrKey === currentOcrKey) {
        applyGraphConversionFromCachedOcr();
        return;
      }

      var jobId = ++jobIdCounter;
      function showProgress(msg, pct) {
        if (jobId !== jobIdCounter) return;
        var clamped = Math.max(5, Math.min(100, Math.round(pct || 10)));
        $statusWrap.html(
          '<div class="pdf-status-bar">' +
          '<div class="pdf-status-header"><div class="pdf-status-text">' + escapeHtml(msg) + '</div></div>' +
          '<div class="pdf-progress-track"><div class="pdf-progress-fill" style="width:' + clamped + '%"></div></div>' +
          '</div>'
        );
      }

      var rawCanvas = buildPreprocessedCanvas(sourceItem, 'none', false);

      if (engine === 'gemini' || engine === 'openai') {
        var apiKey = ($('#mermaid-api-key').val() || '').trim();
        if (!apiKey) {
          $statusWrap.html(
            '<div class="alert"><strong class="text-error">API Key Required:</strong> Please enter your ' +
            (engine === 'gemini' ? 'Google Gemini' : 'OpenAI') +
            ' API Key in Settings, or switch Conversion Engine back to <strong>Local OCR &amp; Spatial Layout (Free)</strong>.</div>'
          );
          return;
        }
        try {
          localStorage.setItem('OT_MERMAID_VISION_KEY', apiKey);
        } catch (e) {}

        showProgress('Analyzing diagram structure with ' + (engine === 'gemini' ? 'Gemini Vision' : 'OpenAI Vision') + '...', 45);
        callVisionApi(rawCanvas, engine, apiKey, diagramType, direction).then(function (rawMermaid) {
          if (jobId !== jobIdCounter) return;
          var formattedCode = wrapMermaidCode(rawMermaid, outputFormat);
          $textarea.val(formattedCode);
          $statusWrap.html(
            '<div class="pdf-status-bar">' +
            '<div class="pdf-status-header">' +
            '<div class="pdf-status-text">Mermaid Diagram Generated via AI Vision</div>' +
            '<div class="pdf-toolbar-actions">' +
            '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-raw">Copy Mermaid Code</button>' +
            '<button type="button" class="btn btn-secondary btn-sm" id="btn-copy-mermaid-md">Copy ```mermaid</button>' +
            '<button type="button" class="btn btn-execute btn-sm" id="btn-download-mermaid-code">Download Code</button>' +
            '</div>' +
            '</div>' +
            '<div class="ocr-metrics-row" id="mermaid-metrics-row"></div>' +
            '</div>'
          );
          updateOutputs(formattedCode, null, null);
        }).catch(function (err) {
          if (jobId !== jobIdCounter) return;
          $statusWrap.html(
            '<div class="alert"><strong class="text-error">Vision API Error:</strong> ' +
            escapeHtml(err && err.message ? err.message : String(err)) +
            '</div>'
          );
        });
        return;
      }

      // First run geometric sequence diagram detection on raw pixels
      var rawCtx = rawCanvas.getContext('2d');
      var rawImgData = rawCtx.getImageData(0, 0, rawCanvas.width, rawCanvas.height);
      var seqAnalysis = analyzeSequenceDiagramPixels(rawImgData.data, rawCanvas.width, rawCanvas.height);

      if (seqAnalysis.isSequenceDiagram && (diagramType === 'auto' || diagramType === 'sequence')) {
        showProgress('Sequence diagram detected (' + seqAnalysis.participants.length + ' participants, ' + seqAnalysis.messages.length + ' arrows). Reading labels...', 15);
        var sheetData = buildSequenceOcrSheetData(rawImgData.data, rawCanvas.width, rawCanvas.height, seqAnalysis);
        var sheetCanvas = document.createElement('canvas');
        sheetCanvas.width = sheetData.width;
        sheetCanvas.height = sheetData.height;
        var sheetCtx = sheetCanvas.getContext('2d');
        var sheetImageData = sheetCtx.createImageData(sheetData.width, sheetData.height);
        sheetImageData.data.set(sheetData.rgba);
        sheetCtx.putImageData(sheetImageData, 0, 0);

        recognizeWithTesseract(sheetCanvas, lang, function (m) {
          if (jobId !== jobIdCounter || !m) return;
          var st = String(m.status || 'Reading sequence labels');
          var p = typeof m.progress === 'number' ? m.progress : 0;
          var label = st === 'recognizing text'
            ? ('Reading participants & message labels (' + Math.round(p * 100) + '%)...')
            : (st.charAt(0).toUpperCase() + st.slice(1) + ' (' + Math.round(p * 100) + '%)...');
          showProgress(label, 15 + p * 80);
        }).then(function (res) {
          if (jobId !== jobIdCounter) return;
          var ocrRes = (res && res.data) ? res.data : (res || {});
          var bandTexts = mapOcrToSequenceBands(ocrRes, sheetData.bands);
          lastOcrData = {
            _seqAnalysis: seqAnalysis,
            _bandTexts: bandTexts,
            text: ocrRes.text || '',
            lines: ocrRes.lines || []
          };
          lastOcrKey = currentOcrKey;
          applyGraphConversionFromCachedOcr();
        }).catch(function (err) {
          if (jobId !== jobIdCounter) return;
          $statusWrap.html(
            '<div class="alert"><strong class="text-error">Diagram Conversion Failed:</strong> ' +
            escapeHtml(err && err.message ? err.message : String(err)) +
            '</div>'
          );
        });
        return;
      }

      var cleanCanvas = buildPreprocessedCanvas(sourceItem, preprocessMode, true);
      showProgress('Scanning diagram nodes & spatial layout (' + lang + ')...', 12);
      recognizeWithTesseract(cleanCanvas, lang, function (m) {
        if (jobId !== jobIdCounter || !m) return;
        var st = String(m.status || 'Analyzing diagram');
        var p = typeof m.progress === 'number' ? m.progress : 0;
        var label = st === 'recognizing text'
          ? ('Detecting diagram nodes & coordinates (' + Math.round(p * 100) + '%)...')
          : (st.charAt(0).toUpperCase() + st.slice(1) + ' (' + Math.round(p * 100) + '%)...');
        showProgress(label, 12 + p * 82);
      }).then(function (res) {
        if (jobId !== jobIdCounter) return;
        lastOcrData = (res && res.data) ? res.data : (res || {});
        lastOcrKey = currentOcrKey;
        applyGraphConversionFromCachedOcr();
      }).catch(function (err) {
        if (jobId !== jobIdCounter) return;
        $statusWrap.html(
          '<div class="alert"><strong class="text-error">Diagram Conversion Failed:</strong> ' +
          escapeHtml(err && err.message ? err.message : String(err)) +
          '</div>'
        );
      });
    }

    function loadDiagramFile(file) {
      if (!file) return;
      if (!(/^image\//i.test(file.type) || /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name || ''))) {
        if (window.showMessage) showMessage('Please select a valid image file (JPG, PNG, WebP, BMP).', true);
        return;
      }
      loadImageFromFile(file).then(function (loaded) {
        if (sourceItem && sourceItem.url) URL.revokeObjectURL(sourceItem.url);
        loaded.rotation = 0;
        sourceItem = loaded;
        lastOcrData = null;
        lastOcrKey = '';
        renderSourceCard();
        if ($('#auto-update').prop('checked')) {
          runImageToMermaid(true);
        }
      }).catch(function (err) {
        if (window.showMessage) showMessage(err && err.message ? err.message : 'Failed to load image', true);
      });
    }

    $('#mermaid-dropzone').on('dragover', function (e) {
      e.preventDefault();
      $(this).addClass('hover');
    }).on('dragleave', function () {
      $(this).removeClass('hover');
    }).on('drop', function (e) {
      e.preventDefault();
      $(this).removeClass('hover');
      var dt = e.originalEvent && e.originalEvent.dataTransfer;
      if (dt && dt.files && dt.files[0]) loadDiagramFile(dt.files[0]);
    });

    $('#mermaid-file-input').on('change', function () {
      if (this.files && this.files[0]) loadDiagramFile(this.files[0]);
      this.value = '';
    });

    $('#btn-mermaid-paste').on('click', function () {
      if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
        navigator.clipboard.read().then(function (clipItems) {
          var found = false;
          var chain = Promise.resolve();
          clipItems.forEach(function (clipItem) {
            var imgType = (clipItem.types || []).find(function (t) { return /^image\//i.test(t); });
            if (imgType && !found) {
              found = true;
              chain = chain.then(function () {
                return clipItem.getType(imgType).then(function (blob) {
                  var ext = imgType.split('/')[1] || 'png';
                  loadDiagramFile(new File([blob], 'diagram-clipboard-' + Date.now() + '.' + ext, { type: imgType }));
                });
              });
            }
          });
          return chain.then(function () {
            if (!found && window.showMessage) {
              showMessage('No image found in clipboard. Take a screenshot and press Ctrl+V.', true);
            }
          });
        }).catch(function () {
          if (window.showMessage) showMessage('Press Ctrl+V (or Cmd+V) anywhere on this page to paste a diagram screenshot.');
        });
      } else if (window.showMessage) {
        showMessage('Press Ctrl+V (or Cmd+V) anywhere on this page to paste a diagram screenshot.');
      }
    });

    $(document).on('paste', function (e) {
      if ($(e.target).is('input, textarea')) return;
      var cd = e.originalEvent && e.originalEvent.clipboardData;
      if (!cd || !cd.items) return;
      for (var i = 0; i < cd.items.length; i++) {
        var item = cd.items[i];
        if (item.kind === 'file' && /^image\//i.test(item.type)) {
          var blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            var ext = (item.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
            loadDiagramFile(new File([blob], 'pasted-diagram-' + Date.now() + '.' + ext, { type: item.type }));
            if (window.showMessage) showMessage('Diagram image pasted from clipboard');
            break;
          }
        }
      }
    });

    $('#mermaid-file-list').on('click', '#btn-mermaid-rot-left', function () {
      if (!sourceItem) return;
      sourceItem.rotation = ((sourceItem.rotation || 0) + 270) % 360;
      renderSourceCard();
      if ($('#auto-update').prop('checked')) runImageToMermaid(true);
    });

    $('#mermaid-file-list').on('click', '#btn-mermaid-rot-right', function () {
      if (!sourceItem) return;
      sourceItem.rotation = ((sourceItem.rotation || 0) + 90) % 360;
      renderSourceCard();
      if ($('#auto-update').prop('checked')) runImageToMermaid(true);
    });

    $('#mermaid-file-list').on('click', '#btn-mermaid-remove', function () {
      if (sourceItem && sourceItem.url) URL.revokeObjectURL(sourceItem.url);
      sourceItem = null;
      lastOcrData = null;
      lastOcrKey = '';
      renderSourceCard();
      $('#mermaid-output-code').val('');
      runImageToMermaid(false);
    });

    $('#mermaid-engine').on('change', function () {
      var val = $(this).val();
      var isAi = val === 'gemini' || val === 'openai';
      $('#mermaid-api-key-setting').toggle(isAi);
      $('.mermaid-local-only').toggle(!isAi);
      if ($('#auto-update').prop('checked') && sourceItem) {
        runImageToMermaid(false);
      }
    });

    $('#mermaid-diagram-type').on('change', function () {
      var v = $(this).val();
      var isFlow = v === 'flowchart' || v === 'auto';
      $('#mermaid-direction-setting, #mermaid-node-style-setting').toggle(isFlow);
      if ($('#auto-update').prop('checked') && sourceItem) {
        runImageToMermaid(false);
      }
    });

    $('.js-pdf-option').on('change', function () {
      if ($('#auto-update').prop('checked') && sourceItem) {
        runImageToMermaid(false);
      }
    });

    var codeEditTimer = null;
    $('#mermaid-output-code').on('input', function () {
      var currentCode = $(this).val() || '';
      clearTimeout(codeEditTimer);
      codeEditTimer = setTimeout(function () {
        updateOutputs(currentCode, null, null);
      }, 180);
    });

    function copyTextToClipboard(text, message) {
      if (!text) {
        if (window.showMessage) showMessage('No Mermaid code to copy.', true);
        return;
      }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          if (window.showMessage) showMessage(message);
        });
      } else {
        var $temp = $('<textarea>').val(text).appendTo('body').select();
        document.execCommand('copy');
        $temp.remove();
        if (window.showMessage) showMessage(message);
      }
    }

    $('#output').on('click', '#btn-copy-mermaid-raw', function () {
      var raw = unwrapMermaidCode($('#mermaid-output-code').val() || '');
      copyTextToClipboard(raw, 'Raw Mermaid code copied');
    });

    $('#output').on('click', '#btn-copy-mermaid-md', function () {
      var raw = unwrapMermaidCode($('#mermaid-output-code').val() || '');
      var md = raw ? ('```mermaid\n' + raw + '\n```') : '';
      copyTextToClipboard(md, 'Markdown ```mermaid block copied');
    });

    $('#output').on('click', '#btn-download-mermaid-code', function () {
      var code = $('#mermaid-output-code').val() || '';
      if (!code) {
        if (window.showMessage) showMessage('No Mermaid code to download.', true);
        return;
      }
      var outFormat = $('#mermaid-output-format').val() || 'raw';
      var defaultExt = outFormat === 'markdown' ? '.md' : '.mmd';
      var outFilename = ($('#mermaid-output-filename').val() || ('diagram' + defaultExt)).trim() || ('diagram' + defaultExt);
      var bytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(code)
        : stringToAsciiBytes(code);
      triggerBlobDownload(bytes, outFilename, 'text/plain;charset=utf-8');
    });

    $('#output').on('click', '#btn-download-mermaid-svg', function () {
      if (!lastSvgMarkup) {
        if (window.showMessage) showMessage('No rendered SVG diagram available to download.', true);
        return;
      }
      var bytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(lastSvgMarkup)
        : stringToAsciiBytes(lastSvgMarkup);
      triggerBlobDownload(bytes, 'mermaid-diagram.svg', 'image/svg+xml;charset=utf-8');
    });

    runImageToMermaid(false);
    return function () {
      runImageToMermaid(true);
    };
  }

  var api = {
    computePageLayout: computePageLayout,
    buildPdfFromJpegs: buildPdfFromJpegs,
    buildZip: buildZip,
    crc32: crc32,
    parsePageRange: parsePageRange,
    drawWatermark: drawWatermark,
    preprocessOcrPixels: preprocessOcrPixels,
    formatOcrText: formatOcrText,
    computeTextMetrics: computeTextMetrics,
    combineOcrResults: combineOcrResults,
    sanitizeMermaidLabel: sanitizeMermaidLabel,
    formatMermaidNodeDef: formatMermaidNodeDef,
    analyzeSequenceDiagramPixels: analyzeSequenceDiagramPixels,
    buildSequenceOcrSheetData: buildSequenceOcrSheetData,
    mapOcrToSequenceBands: mapOcrToSequenceBands,
    buildSequenceMermaidFromAnalysis: buildSequenceMermaidFromAnalysis,
    cleanDiagramPixelsForOcr: cleanDiagramPixelsForOcr,
    extractSpatialGraphFromOcr: extractSpatialGraphFromOcr,
    buildMermaidFromOcrData: buildMermaidFromOcrData,
    wrapMermaidCode: wrapMermaidCode,
    unwrapMermaidCode: unwrapMermaidCode,
    formatBytes: formatBytes,
    initJpgToPdf: initJpgToPdf,
    initPdfToJpg: initPdfToJpg,
    initWatermark: initWatermark,
    initImageToText: initImageToText,
    initImageToMermaid: initImageToMermaid
  };

  if (typeof window !== 'undefined') {
    window.pdfTools = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
