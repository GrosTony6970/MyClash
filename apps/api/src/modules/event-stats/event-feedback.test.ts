import { describe, expect, it } from 'vitest';
import { summariseFeedback, MIN_SEGMENT_SIZE, type FeedbackRow } from './event-feedback';

function row(overrides: Partial<FeedbackRow> = {}): FeedbackRow {
  return {
    respondentRole: 'fighter',
    rating: 4,
    comment: null,
    isAttributed: false,
    ...overrides,
  };
}

function rows(count: number, overrides: Partial<FeedbackRow> = {}): FeedbackRow[] {
  return Array.from({ length: count }, () => row(overrides));
}

describe('summariseFeedback', () => {
  it('averages to one decimal, which is all the sample supports', () => {
    const summary = summariseFeedback([row({ rating: 4 }), row({ rating: 5 }), row({ rating: 5 })]);
    expect(summary.totalResponses).toBe(3);
    expect(summary.averageRating).toBe(4.7);
  });

  it('handles an event nobody answered without dividing by zero', () => {
    expect(summariseFeedback([])).toEqual({
      totalResponses: 0,
      averageRating: 0,
      segments: [],
      comments: [],
    });
  });

  it('breaks down by role once a segment is big enough', () => {
    const summary = summariseFeedback([
      ...rows(MIN_SEGMENT_SIZE, { respondentRole: 'fighter', rating: 4 }),
      ...rows(MIN_SEGMENT_SIZE, { respondentRole: 'referee', rating: 2 }),
    ]);
    expect(summary.segments).toEqual([
      { role: 'fighter', responses: 3, averageRating: 4 },
      { role: 'referee', responses: 3, averageRating: 2 },
    ]);
  });

  it('SUPPRESSES a segment small enough to name the person who answered', () => {
    // One referee answering makes "referees: 1, avg 2" a signature. This is the
    // failure that would betray someone who answered believing it was anonymous.
    const summary = summariseFeedback([
      ...rows(4, { respondentRole: 'fighter', rating: 5 }),
      row({ respondentRole: 'referee', rating: 1 }),
    ]);
    // The fighters fold in too: "fighters: 4, avg 5" beside "5 answers, avg 4.2" gives the
    // referee's 1 by subtraction.
    expect(summary.segments).toEqual([{ role: 'other', responses: 5, averageRating: 4.2 }]);
  });

  it('folds the smallest shown role in, and leaves the others on their own', () => {
    const summary = summariseFeedback([
      ...rows(5, { respondentRole: 'fighter', rating: 5 }),
      ...rows(3, { respondentRole: 'instructor', rating: 3 }),
      row({ respondentRole: 'referee', rating: 1 }),
    ]);
    expect(summary.segments).toEqual([
      { role: 'fighter', responses: 5, averageRating: 5 },
      { role: 'other', responses: 4, averageRating: 2.5 },
    ]);
  });

  it('pools two small roles, and folds nothing more once the pool holds three', () => {
    const summary = summariseFeedback([
      ...rows(4, { respondentRole: 'fighter', rating: 5 }),
      ...rows(2, { respondentRole: 'referee', rating: 1 }),
      row({ respondentRole: 'instructor', rating: 4 }),
    ]);
    expect(summary.segments).toEqual([
      { role: 'fighter', responses: 4, averageRating: 5 },
      { role: 'other', responses: 3, averageRating: 2 },
    ]);
  });

  it('shows no breakdown at all when fewer than three people answered', () => {
    const summary = summariseFeedback([
      row({ respondentRole: 'fighter', rating: 5 }),
      row({ respondentRole: 'referee', rating: 1 }),
    ]);
    expect(summary.segments).toEqual([]);
    expect(summary.totalResponses).toBe(2);
  });

  it('counts only the anonymous answers: two signed ones do not hide the third', () => {
    // The two signed ratings are printed beside their names, so "referees: 3, avg 3.7" would give
    // the third referee's rating.
    const signed = { isAttributed: true, respondentName: 'Jean Dupont', comment: 'Fine' };
    const summary = summariseFeedback([
      ...rows(4, { respondentRole: 'fighter', rating: 5 }),
      ...rows(2, { respondentRole: 'referee', rating: 5, ...signed }),
      row({ respondentRole: 'referee', rating: 1 }),
    ]);
    expect(summary.segments).toEqual([{ role: 'other', responses: 7, averageRating: 4.4 }]);
  });

  it('a role where everybody signed stands on its own from three answers', () => {
    const summary = summariseFeedback([
      ...rows(3, { respondentRole: 'fighter', rating: 4 }),
      ...rows(3, { respondentRole: 'referee', rating: 2, isAttributed: true }),
    ]);
    expect(summary.segments.map((s) => s.role)).toEqual(['fighter', 'referee']);
  });

  it('one signed answer in a small role folds no other role in: its author chose to be named', () => {
    const summary = summariseFeedback([
      ...rows(4, { respondentRole: 'fighter', rating: 5 }),
      row({ respondentRole: 'referee', rating: 1, isAttributed: true }),
    ]);
    expect(summary.segments).toEqual([
      { role: 'fighter', responses: 4, averageRating: 5 },
      { role: 'other', responses: 1, averageRating: 1 },
    ]);
  });

  it('still counts a suppressed response in the total and the overall average', () => {
    // Suppression hides WHO, never the answer itself — dropping it would let a
    // lone critical voice vanish from the headline number.
    const summary = summariseFeedback([
      ...rows(4, { respondentRole: 'fighter', rating: 5 }),
      row({ respondentRole: 'referee', rating: 1 }),
    ]);
    expect(summary.totalResponses).toBe(5);
    expect(summary.averageRating).toBe(4.2);
  });

  it.each([
    ['one anonymous answer', [row({ rating: 1 })]],
    ['two anonymous answers', rows(2, { rating: 1 })],
    ['one, beside signed ones', [row({ rating: 1 }), ...rows(5, { isAttributed: true })]],
  ])('gives no average for %s: it would give their rating away', (_, answers) => {
    const summary = summariseFeedback(answers);
    expect(summary.averageRating).toBeNull();
    // How many answered is still said, so the page can say why there is no rating.
    expect(summary.totalResponses).toBe(answers.length);
  });

  it.each([
    ['three anonymous answers', rows(3, { rating: 2 })],
    ['one signed answer: its author chose to be named', [row({ rating: 2, isAttributed: true })]],
  ])('gives the average of %s', (_, answers) => {
    expect(summariseFeedback(answers).averageRating).toBe(2);
  });

  it('leaves a comment unattributed unless the respondent opted in', () => {
    const summary = summariseFeedback([
      row({ comment: 'Ran late all day', isAttributed: false, respondentName: 'Jean Dupont' }),
    ]);
    expect(summary.comments).toEqual([
      // The only anonymous answer: its rating is held back too.
      { rating: null, comment: 'Ran late all day', attributedTo: null },
    ]);
  });

  it('names a respondent who did opt in', () => {
    const summary = summariseFeedback([
      row({ comment: 'Great pistes', isAttributed: true, respondentName: 'Jean Dupont' }),
    ]);
    expect(summary.comments[0]!.attributedTo).toBe('Jean Dupont');
  });

  it('trusts the FLAG, not the presence of a name', () => {
    // If a name reaches this layer by any other route on an unattributed row,
    // it must still not be shown.
    const summary = summariseFeedback([
      row({ comment: 'x', isAttributed: false, respondentName: 'Leaked Name' }),
    ]);
    expect(JSON.stringify(summary)).not.toContain('Leaked Name');
  });

  it('drops whitespace-only comments rather than rendering empty quotes', () => {
    expect(summariseFeedback([row({ comment: '   ' })]).comments).toEqual([]);
  });
});

describe('the rating beside a comment', () => {
  const comment = 'Ran late all day';
  it('is left out while too few answered without signing: the headline shows none either', () => {
    const { averageRating, comments } = summariseFeedback([
      row({ comment, isAttributed: false }),
      row({ comment: 'Great pistes', isAttributed: true, respondentName: 'Jean Dupont' }),
    ]);
    expect(averageRating).toBeNull();
    // The signed one chose to be named, rating included.
    expect(comments.map(({ rating }) => rating)).toEqual([null, 4]);
  });

  it('is shown from three anonymous answers on', () => {
    const { comments } = summariseFeedback(
      [1, 2, 3].map(() => row({ comment, isAttributed: false })),
    );
    expect(comments.map(({ rating }) => rating)).toEqual([4, 4, 4]);
  });
});
