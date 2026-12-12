'use strict';

const Playground = (() => {
  const example = {
    draft: `In today's rapidly evolving landscape, a missed delivery can derail an entire workday. At Finch, our support team received 83 questions about late parcels last Friday.

To address this challenge, we're excited to introduce a seamless new way to track your orders. Our dashboard leverages real-time updates to keep you informed every step of the way.

It is important to note that the dashboard refreshes every 10 minutes. If your package is delayed, you'll see a new arrival window and a link to contact the driver.

This marks a pivotal moment in our journey to transform the delivery experience.`,
    revision: `A missed delivery can cost you a day of work. Last Friday, Finch’s support team received 83 questions about late parcels.

You can now track orders on our dashboard. It refreshes every 15 minutes. If a package is late, you’ll see a new delivery window and a link to contact the driver.`,
  };

  const guidance = {
    tier1: 'This word often stands in for a specific action or detail. Check what it adds here.',
    'tier1-clarity': 'Can you say the same thing with fewer words?',
    tier2: 'Several familiar terms appear close together. Consider keeping the most precise one.',
    transition: 'Try starting with the main point. Keep the transition if it explains how the ideas connect.',
    filler: 'Read the sentence without this phrase. If the meaning holds, you can cut it.',
    'significance-inflation': 'Show what changed for the reader. A concrete consequence can replace a claim of importance.',
    'vague-attribution': 'Name the source if you have it. Otherwise, flag the gap for review.',
    'generic-conclusion': 'Try ending on the last concrete detail or the next step for your reader.',
    'em-dash': 'Check the rhythm of these interruptions. Keep the ones that sound like you.',
    'uniformity': 'Read the paragraph aloud. Where would a pause help the reader?',
    'low-ttr': 'Repeated terminology can help clarity. Keep it consistent when the same thing is meant.',
  };
  const levels = ['critical', 'high', 'medium', 'low'];
  const unscored = {
    Empty: 'Paste a passage to start a local audit.',
    'Too short': 'The detector needs at least 10 words of prose.',
    'Unsupported script': 'The detector needs English text with word boundaries.',
    'Text too long': 'Review sections of up to 10,000 words at a time.',
  };

  // A deduplicated issue often lacks an index. Only infer a location for a
  // unique literal match. Never guess between a quote and the same prose.
  function locate(text, issue) {
    if (!issue.text) return null;
    const length = issue.text.length;
    let start = issue.index;
    const needle = issue.text.toLowerCase();
    if (!Number.isInteger(start)) {
      const folded = text.toLowerCase();
      if (folded.length !== text.length || needle.length !== length) return null;
      start = folded.indexOf(needle);
      if (start !== folded.lastIndexOf(needle)) return null;
    }
    if (start < 0 || text.slice(start, start + length).toLowerCase() !== needle) return null;
    return { start, end: start + length };
  }

  function scan(engine, text, options) {
    const raw = engine.analyzeText(text, options);
    const rows = raw.issues.map(issue => ({
      ...issue, range: locate(text, issue), label: engine.TYPE_LABELS[issue.type] || issue.type,
      advice: guidance[issue.type] || (issue.suggestion ? '' : 'Read this in context. Keep intentional wording and protect quotations.'),
    }));
    rows.sort((a, b) => (a.range?.start ?? Infinity) - (b.range?.start ?? Infinity));
    const reason = raw.document_classification === 'UNSCORED' ? unscored[raw.label] || raw.label : '';
    return { raw, rows, reason, words: raw.stats.wordCount };
  }

  function review(engine, validator, texts, options, dual) {
    const draft = scan(engine, texts.draft, options);
    if (!dual) return { draft };
    const revision = scan(engine, texts.revision, options);
    // Reuse scans so residual counts honor the context chosen by the writer.
    const detector = { analyzeText: text => text === texts.draft ? draft.raw : revision.raw };
    const checks = texts.draft.trim() && texts.revision.trim() && !draft.raw.tooLong && !revision.raw.tooLong
      ? validator.validate(texts.draft, texts.revision, { detector, residualPolicy: 'warn' })
      : null;
    return { draft, revision, checks };
  }

  function report(review, options) {
    const lines = ['Writing audit · avoid-ai-writing', options.contextMode + ' / ' + options.sourceMode,
      'English writing patterns cannot establish authorship. Review meaning independently.'];
    for (const name of ['draft', 'revision']) {
      const result = review[name];
      if (!result) continue;
      lines.push('', name === 'draft' ? 'DRAFT' : 'REVISION', result.words + ' words');
      if (result.reason) {
        lines.push('Unscored. ' + result.reason);
        continue;
      }
      lines.push(result.rows.length + ' findings');
      for (const r of result.rows) {
        const position = r.range ? ' at offset ' + r.range.start : '';
        lines.push('', '[' + r.severity + '] ' + r.label + ' (' + r.type + ')' + position,
          r.text, r.advice);
        if (r.suggestion) lines.push('Consider ' + r.suggestion);
      }
    }
    if (review.revision) {
      const check = review.checks;
      lines.push('', 'PRESERVATION');
      if (!check) lines.push('Checks did not run.');
      else {
        lines.push(check.errors.length + ' mechanical errors, ' + check.warnings.length + ' warnings');
        for (const key of ['errors', 'warnings']) {
          for (const entry of check[key]) lines.push('[' + key + '] ' + entry.code + ' — ' + entry.message);
        }
        lines.push('Residual pattern check · ' + check.quality.status + '. Review all claims against the original.');
      }
    }
    return lines.join('\n') + '\n';
  }

  return { example, levels, review, report, locate };
})();

if (typeof module !== 'undefined') module.exports = Playground;
