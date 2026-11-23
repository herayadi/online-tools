(function (root) {
  'use strict';

  var letterRegex = null;
  var digitRegex = null;
  try {
    letterRegex = new RegExp('^\\p{L}$', 'u');
    digitRegex = new RegExp('^\\p{Nd}$', 'u');
  } catch (e) {
    letterRegex = /^[A-Za-z]$/;
    digitRegex = /^[0-9]$/;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatNumber(num) {
    return Number(num || 0).toLocaleString('en-US');
  }

  function formatBytes(bytes) {
    var b = Number(bytes || 0);
    if (b < 1024) {
      return formatNumber(b) + ' B';
    }
    var units = ['KB', 'MB', 'GB', 'TB'];
    var value = b;
    var unitIndex = -1;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex++;
    }
    return value.toFixed(2) + ' ' + units[unitIndex] + ' (' + formatNumber(b) + ' B)';
  }

  function getUtf8ByteLength(text) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(text).length;
    }
    return unescape(encodeURIComponent(text)).length;
  }

  function getGraphemes(text) {
    if (!text) {
      return [];
    }
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      var segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      var segments = [];
      var iterator = segmenter.segment(text)[Symbol.iterator]();
      var step = iterator.next();
      while (!step.done) {
        segments.push(step.value.segment);
        step = iterator.next();
      }
      return segments;
    }
    return Array.from(text);
  }

  function countOccurrences(text, term, caseSensitive) {
    if (!term || !text) {
      return 0;
    }
    var haystack = caseSensitive ? text : text.toLowerCase();
    var needle = caseSensitive ? term : term.toLowerCase();
    if (!needle) {
      return 0;
    }
    var count = 0;
    var pos = 0;
    while (true) {
      var found = haystack.indexOf(needle, pos);
      if (found === -1) {
        break;
      }
      count++;
      pos = found + needle.length;
    }
    return count;
  }

  function getCharLabel(ch) {
    if (ch === ' ') return 'Space';
    if (ch === '\t') return 'Tab (\\t)';
    if (ch === '\n') return 'LF (\\n)';
    if (ch === '\r') return 'CR (\\r)';
    if (ch === '\r\n') return 'CRLF (\\r\\n)';
    if (ch === '\u00A0') return 'NBSP';
    if (ch.length === 1) {
      var code = ch.charCodeAt(0);
      if (code < 32 || code === 127) {
        return 'U+' + code.toString(16).toUpperCase().padStart(4, '0');
      }
    }
    if (/^\s+$/.test(ch)) {
      var cp = ch.codePointAt(0);
      return 'Space (U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ')';
    }
    return ch;
  }

  function analyze(rawText, options) {
    var opts = options || {};
    var raw = rawText == null ? '' : String(rawText);
    var trimWhitespace = Boolean(opts.trimWhitespace);
    var searchTerm = opts.searchTerm != null ? String(opts.searchTerm) : '';
    var caseSensitive = Boolean(opts.caseSensitive);

    var text = trimWhitespace ? raw.trim() : raw;
    var codePointChars = Array.from(text);
    var graphemeList = getGraphemes(text);

    var noSpacesText = text.replace(/\s/g, '');
    var codePointNoSpaces = Array.from(noSpacesText);

    var trimmed = text.trim();
    var words = trimmed ? trimmed.split(/\s+/).length : 0;

    var lineArray = text.length === 0 ? [] : text.split(/\r\n|\r|\n/);
    var lines = lineArray.length;
    var nonEmptyLines = 0;
    for (var i = 0; i < lineArray.length; i++) {
      if (lineArray[i].trim().length > 0) {
        nonEmptyLines++;
      }
    }

    var paragraphs = 0;
    if (trimmed.length > 0) {
      var paraParts = trimmed.split(/\r?\n\s*\r?\n+/);
      for (var p = 0; p < paraParts.length; p++) {
        if (paraParts[p].trim().length > 0) {
          paragraphs++;
        }
      }
    }

    var sentences = 0;
    if (trimmed.length > 0) {
      var sentenceParts = trimmed.split(/[.!?]+(?:\s+|$)/);
      for (var s = 0; s < sentenceParts.length; s++) {
        if (sentenceParts[s].trim().length > 0) {
          sentences++;
        }
      }
    }

    var letters = 0;
    var digits = 0;
    var whitespace = 0;
    var punctuationAndSymbols = 0;

    for (var c = 0; c < codePointChars.length; c++) {
      var cpChar = codePointChars[c];
      if (/\s/.test(cpChar)) {
        whitespace++;
      } else if (letterRegex.test(cpChar)) {
        letters++;
      } else if (digitRegex.test(cpChar)) {
        digits++;
      } else {
        punctuationAndSymbols++;
      }
    }

    var freqMap = Object.create(null);
    for (var g = 0; g < graphemeList.length; g++) {
      var gr = graphemeList[g];
      freqMap[gr] = (freqMap[gr] || 0) + 1;
    }

    var totalVisual = graphemeList.length;
    var freqKeys = Object.keys(freqMap);
    var topCharacters = freqKeys.map(function (ch) {
      var count = freqMap[ch];
      return {
        char: ch,
        label: getCharLabel(ch),
        count: count,
        percent: totalVisual > 0 ? (count / totalVisual) * 100 : 0
      };
    }).sort(function (a, b) {
      if (b.count !== a.count) {
        return b.count - a.count;
      }
      var ca = a.char.codePointAt(0) || 0;
      var cb = b.char.codePointAt(0) || 0;
      return ca - cb;
    }).slice(0, 15);

    var searchCount = searchTerm ? countOccurrences(text, searchTerm, caseSensitive) : 0;

    return {
      characters: text.length,
      codePoints: codePointChars.length,
      graphemes: graphemeList.length,
      charactersNoSpaces: noSpacesText.length,
      codePointsNoSpaces: codePointNoSpaces.length,
      bytesUtf8: getUtf8ByteLength(text),
      words: words,
      lines: lines,
      nonEmptyLines: nonEmptyLines,
      paragraphs: paragraphs,
      sentences: sentences,
      letters: letters,
      digits: digits,
      whitespace: whitespace,
      punctuationAndSymbols: punctuationAndSymbols,
      searchTerm: searchTerm,
      caseSensitive: caseSensitive,
      searchCount: searchCount,
      trimWhitespace: trimWhitespace,
      topCharacters: topCharacters
    };
  }

  function formatSummary(stats) {
    var lines = [
      'Characters: ' + formatNumber(stats.characters),
      'Characters (No Spaces): ' + formatNumber(stats.charactersNoSpaces),
      'Unicode Code Points: ' + formatNumber(stats.codePoints),
      'Grapheme Clusters: ' + formatNumber(stats.graphemes),
      'UTF-8 Bytes: ' + formatNumber(stats.bytesUtf8),
      'Words: ' + formatNumber(stats.words),
      'Lines: ' + formatNumber(stats.lines) + (stats.lines > 0 ? ' (' + formatNumber(stats.nonEmptyLines) + ' non-empty)' : ''),
      'Paragraphs: ' + formatNumber(stats.paragraphs),
      'Sentences: ' + formatNumber(stats.sentences),
      'Letters: ' + formatNumber(stats.letters),
      'Digits: ' + formatNumber(stats.digits),
      'Whitespace: ' + formatNumber(stats.whitespace),
      'Punctuation & Symbols: ' + formatNumber(stats.punctuationAndSymbols)
    ];
    if (stats.searchTerm) {
      lines.push(
        'Search "' + stats.searchTerm + '" (' + (stats.caseSensitive ? 'case-sensitive' : 'case-insensitive') + '): ' + formatNumber(stats.searchCount)
      );
    }
    return lines.join('\n');
  }

  function renderHtml(stats) {
    var html = '';

    html += '<div class="sc-stats-grid">';
    html += '<div class="sc-stat-card sc-stat-primary"><div class="sc-stat-value">' + formatNumber(stats.characters) + '</div><div class="sc-stat-label">Characters</div></div>';
    html += '<div class="sc-stat-card"><div class="sc-stat-value">' + formatNumber(stats.charactersNoSpaces) + '</div><div class="sc-stat-label">No Spaces</div></div>';
    html += '<div class="sc-stat-card"><div class="sc-stat-value">' + formatNumber(stats.words) + '</div><div class="sc-stat-label">Words</div></div>';
    html += '<div class="sc-stat-card"><div class="sc-stat-value">' + formatNumber(stats.lines) + '</div><div class="sc-stat-label">Lines</div></div>';
    html += '</div>';

    if (stats.searchTerm) {
      var modeLabel = stats.caseSensitive ? 'case-sensitive' : 'case-insensitive';
      var matchWord = stats.searchCount === 1 ? 'time' : 'times';
      html += '<div class="sc-search-result">';
      html += 'Substring <code>' + escapeHtml(stats.searchTerm) + '</code> appears <strong>' + formatNumber(stats.searchCount) + '</strong> ' + matchWord + ' (' + modeLabel + ').';
      html += '</div>';
    }

    var linesDisplay = formatNumber(stats.lines);
    if (stats.lines > 0) {
      linesDisplay += ' (' + formatNumber(stats.nonEmptyLines) + ' non-empty)';
    }

    var rows = [
      ['Total Characters (.length / UTF-16)', formatNumber(stats.characters)],
      ['Unicode Code Points', formatNumber(stats.codePoints)],
      ['Grapheme Clusters', formatNumber(stats.graphemes)],
      ['Characters (Excluding Spaces)', formatNumber(stats.charactersNoSpaces)],
      ['Code Points (Excluding Spaces)', formatNumber(stats.codePointsNoSpaces)],
      ['UTF-8 Size', formatBytes(stats.bytesUtf8)],
      ['Words', formatNumber(stats.words)],
      ['Sentences', formatNumber(stats.sentences)],
      ['Lines', linesDisplay],
      ['Paragraphs', formatNumber(stats.paragraphs)],
      ['Letters', formatNumber(stats.letters)],
      ['Digits', formatNumber(stats.digits)],
      ['Whitespace', formatNumber(stats.whitespace)],
      ['Punctuation & Symbols', formatNumber(stats.punctuationAndSymbols)]
    ];

    html += '<section><h2>Detailed Statistics</h2><dl class="data-list">';
    for (var i = 0; i < rows.length; i++) {
      html += '<dt>' + escapeHtml(rows[i][0]) + '</dt><dd>' + escapeHtml(rows[i][1]) + '</dd>';
    }
    html += '</dl></section>';

    if (stats.topCharacters.length > 0) {
      html += '<section><h2>Character Frequency (Top 15)</h2><div class="table-wrap"><table class="table"><thead><tr><th>#</th><th>Character</th><th>Count</th><th>Share</th></tr></thead><tbody>';
      for (var j = 0; j < stats.topCharacters.length; j++) {
        var item = stats.topCharacters[j];
        html += '<tr>';
        html += '<td>' + (j + 1) + '</td>';
        html += '<td><span class="sc-char-badge">' + escapeHtml(item.label) + '</span></td>';
        html += '<td>' + formatNumber(item.count) + '</td>';
        html += '<td>' + item.percent.toFixed(1) + '%</td>';
        html += '</tr>';
      }
      html += '</tbody></table></div></section>';
    }

    return html;
  }

  function view(input, trimWhitespace, searchTerm, caseSensitive) {
    var stats = analyze(input, {
      trimWhitespace: Boolean(trimWhitespace),
      searchTerm: searchTerm == null ? '' : String(searchTerm),
      caseSensitive: Boolean(caseSensitive)
    });

    if (typeof jQuery !== 'undefined') {
      jQuery('#output').html(renderHtml(stats));
      jQuery('#output-summary').val(formatSummary(stats));
    }
  }

  var api = {
    analyze: analyze,
    formatBytes: formatBytes,
    formatSummary: formatSummary,
    view: view
  };

  if (typeof window !== 'undefined') {
    window.stringCounter = api;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (typeof window !== 'undefined' && typeof jQuery !== 'undefined') {
    jQuery(function ($) {
      function runCount() {
        if (window.ot && typeof window.ot.execute === 'function') {
          window.ot.execute();
        } else {
          view(
            $('#input').val(),
            $('#trim-whitespace').prop('checked'),
            $('#search-term').val(),
            $('#case-sensitive').prop('checked')
          );
        }
      }

      $(window).one('methodLoad', function () {
        if ($('#output').is(':empty')) {
          runCount();
        }
      });

      $('#clear-input').on('click', function () {
        $('#input').val('').trigger('input').focus();
        runCount();
      });
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
