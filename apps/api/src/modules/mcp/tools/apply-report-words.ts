/** How `apply_draft` tells Claude to read the `report` of a draft of a list of people. */
export const REPORT_NEXT =
  'A draft of people added, registered or taken out, of the referee list, of the referees of a Pool or ' +
  'of their lock answers a `report`: tell the person how many were ' +
  '(`done`), and by name who was skipped and why, who was not saved, who found no place left ' +
  '(`noPlace`), who will not be recognised at another Event (`unmatchable`: no club, HEMA Ratings ' +
  'id or email), who was added with no Fighter profile (`withoutProfile`: they are on the Event, ' +
  'so never add them again; entering them in an individual Tournament links one), and the new ' +
  'clubs. For people taken out, `notSaved` means not taken out by this draft, and a bout of theirs ' +
  'may be deleted already: check it in MyClash. For the referee list, `done` counts the people put on ' +
  'it, changed or taken off, `already_as_asked` means that nothing was to change for them, and ' +
  '`notSaved` that their change was not saved, or only in part: they look at the Referees page. For the ' +
  'referees of a Pool, `report.crew` has the places: `set` ones stand, `notSet` ones do not. Name ' +
  'both, and offer a new draft for the ones that do not. For a lock of the referees, ' +
  '`report.lock.notTold` is how many assignments MyClash could not send to their referee: the referees are ' +
  'locked all the same; above 0, say it, and that an unlock and a new lock send those again. ' +
  'Somebody given with a `club` (null: no club) ' +
  'shares their name with another person of the Event: say the club.';
