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
    formatBytes: formatBytes,
    initJpgToPdf: initJpgToPdf,
    initPdfToJpg: initPdfToJpg,
    initWatermark: initWatermark,
    initImageToText: initImageToText
  };

  if (typeof window !== 'undefined') {
    window.pdfTools = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
