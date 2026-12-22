/**
 * A HEMA Ratings fighter page, written by hand in the shape of a real one. Every person, event and
 * bout is invented. Every opponent is named "Zzyzx", so a test can look for one in an answer.
 */
type Bout = [division: string, stage: string, outcome: string];

const RATED = '<a href="/fighters/details/1/">Zzyzx Opponent</a>';

function bout([division, stage, outcome]: Bout, opponent = RATED, rating = '1567.09', more = '') {
  return `<tr>

<td>${division}</td>
<td>
${stage}                                                                    </td>
<td>
<i class="flag-icon flag-icon-fr" title="France"></i>
${opponent}</td>
<td>${outcome}</td>
<td>
${rating}                                                                    </td>
<td>
43%                                                                    </td>
${more}</tr>`;
}

const HEAD =
  '<th>Division</th><th>Stage</th><th>Opponent</th><th>Outcome</th><th>Opponent rating</th><th>Win chance</th>';

/** One event of a weapon section: `when` reads "October 2025". */
function event(section: number, id: number, when: string, name: string, rows: string, head = HEAD) {
  return `<div class="panel-group" id="accordion_tournament_${section}_${id}." role="tablist">
<div class="panel panel-default">
<div class="panel-heading" role="tab" id="heading_tournament_${section}_${id}" aria-controls="collapse_tournament_${section}_${id}">
<h4 class="panel-title">
<span class="event-title"><i class="flag-icon flag-icon-fr" title="France"></i> ${when} - ${name}</span>
</h4>
</div>
<div id="collapse_tournament_${section}_${id}" class="panel-collapse collapse" aria-labelledby="heading_tournament_${section}_${id}">
<div>
<h4><a href="/events/details/${id}/">${name}</a></h4>
<table class="table table-striped searchTable">
<thead><tr>${head}</tr></thead>
<tbody>
${rows}
</tbody>
</table>
</div></div></div></div>`;
}

/** A weapon section; its title ends with the number of bouts it announces. */
function section(index: number, title: string, events: string[]) {
  return `<div class="panel-group" id="accordion_results_${index}." role="tablist">
<div class="panel-heading" role="tab" id="heading_division_${index}" aria-controls="collapse_division_${index}">
<h4 class="panel-title">
<span class="event-title">${title}</span>
<span style="float:right"><i class="fa-brands fa-youtube"></i></span>
</h4>
</div>
<div id="collapse_division_${index}" class="panel-collapse collapse" aria-labelledby="heading_division_${index}">
${events.join('\n')}
</div></div>`;
}

/** The selected bouts some pages show first. They are in the sections below too. */
const HIGHLIGHTS = `<div class="panel-heading" role="tab" id="heading_patreon_upsets">
<h4 class="panel-title"><span class="event-title">Upsets</span></h4></div>
<table class="table table-striped"><thead><tr><th>Event</th><th>Division</th><th>Stage</th><th>Opponent</th><th>Outcome</th></tr></thead>
<tbody><tr><td><a href="/events/details/900001/">Open de Test</a> (October 2025)</td><td>Mixed Steel Longsword</td><td>Gold Medal Match</td><td>${RATED}</td><td>WIN</td></tr></tbody></table>`;

const LONGSWORD = 'Mixed Steel Longsword';

const LONGSWORD_SECTION = section(0, 'Mixed &amp; Men&#39;s  Steel Longsword - 7 fights', [
  event(
    0,
    900001,
    'October 2025',
    'Open de Test - 2e &#233;dition',
    [
      bout([LONGSWORD, 'Gold Medal Match', 'LOSS']),
      bout([LONGSWORD, 'Pools', 'WIN'], 'Zzyzx Nolink', 'Unrated'),
      bout([LONGSWORD, 'Pools', 'DOUBLE LOSS']),
      bout(["Women's Steel Longsword (Open)", 'Final', 'WIN']),
    ].join('\n'),
  ),
  // A page with a video link has one more column, with no title.
  event(
    0,
    900002,
    'March 2023',
    'L&#39;Épée &amp; Co',
    [
      bout([LONGSWORD, '', 'DRAW'], RATED, '1500', '<td></td>'),
      bout(
        [LONGSWORD, 'Semi &amp;amp; final', 'WIN'],
        RATED,
        '1500',
        '<td><a href="https://video.example/1"><i class="fa"></i></a></td>',
      ),
    ].join('\n'),
    `${HEAD}<th></th>`,
  ),
]);

const SABRE_SECTION = section(1, 'Mixed &amp; Men&#39;s Steel Sabre - 2 fights', [
  event(
    1,
    900001,
    'October 2025',
    'Open de Test - 2e &#233;dition',
    bout(['Mixed Steel Sabre', '1/2', 'LOSS']),
  ),
  event(1, 900003, 'May 2016', 'Coupe Fictive', bout(['Mixed Steel Sabre', 'Third place', 'WIN'])),
]);

const other = (name: string, stage: string, outcome: string) => `<tr>
<td>Mixed Steel Messer</td>
<td>${name}</td>
<td>
${stage}                          </td>
<td>
<i class="flag-icon flag-icon-se" title="Sweden"></i>
${RATED}</td>
<td>${outcome}</td>
</tr>`;

/** The weapons HEMA Ratings gives no rating for: one table, the event in a column of its own. */
const NON_RATED_SECTION = `<div class="panel-group" id="accordion_unrated." role="tablist">
<div class="panel-heading" role="tab" id="heading_unrated" aria-controls="collapse_unrated">
<h4 class="panel-title">
<span class="event-title">Non-rated results - 3 fights</span>
</h4>
</div>
<div id="collapse_unrated" class="panel-collapse collapse" aria-labelledby="heading_unrated">
<table class="table table-striped searchTable">
<thead><tr><th>Division</th><th>Event</th><th>Stage</th><th>Opponent</th><th>Outcome</th></tr></thead>
<tbody>
${other('Coupe Fictive (2e) (May 2016)', 'Final', 'WIN')}
${other('Coupe Fictive (2e) (May 2016)', 'Pool 1', 'LOSS')}
${other('Troph&#233;e Invent&#233; (June 2018)', 'Final', 'LOSS')}
</tbody>
</table>
</div></div>`;

/** With no part, the page of a fighter with no bout. */
const page = (...parts: string[]) =>
  `<!DOCTYPE html><html><body><h2>Invented Fencer</h2>
<h3>Ratings</h3>
${parts.length > 0 ? '<h3>Match results</h3>' : ''}
${parts.join('\n')}<footer><table><tr><td>x</td></tr></table></footer></body></html>`;

/** Two weapon sections (the first announces one bout more than it holds) and the non-rated one. */
export const RESULTS_PAGE = page(HIGHLIGHTS, LONGSWORD_SECTION, SABRE_SECTION, NON_RATED_SECTION);

/** One section, one event, these table rows as they are. */
export const pageWithRows = (rows: string, head = HEAD) =>
  page(
    section(0, 'Mixed Steel Longsword - 2 fights', [
      event(0, 5, 'May 2016', 'Coupe Fictive', rows, head),
    ]),
  );

export { bout, event, HEAD, LONGSWORD, page, section };
