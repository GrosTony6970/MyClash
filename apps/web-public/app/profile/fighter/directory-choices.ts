import type { FormState } from './profile-form';

type Choices = Pick<FormState, 'listedInDirectory' | 'searchIndexable'>;

/**
 * The two directory choices a save sends: both when either changed, neither otherwise. The server
 * dates the choice it is sent (`listing_changed_at`), and a save of another field is not a choice.
 * `saved` is null when what the server holds is not known: both are sent.
 */
export function changedDirectoryChoices(form: Choices, saved: Choices | null): Partial<Choices> {
  const { listedInDirectory } = form;
  // Never send an indexed-but-unlisted pair: the DTO rejects it and
  // the CHECK constraint would too. The UI already forces the toggle
  // off, so this is the second of two guards, not the only one.
  const searchIndexable = listedInDirectory && form.searchIndexable;
  const untouched =
    listedInDirectory === saved?.listedInDirectory && searchIndexable === saved.searchIndexable;
  return untouched ? {} : { listedInDirectory, searchIndexable };
}
