/**
 * What a press under a card of the recap does (rulings 1905, 1908, 1919): the phone's own share window with the
 * picture alone in it, or the picture saved where the browser cannot share a file. `share-link.ts` sends an address.
 */
import { saveFile } from '../save-file';

/** `closed`: the person shut the window, which is no fault. */
export type SharePictureOutcome = 'shared' | 'closed' | 'saved' | 'failed';

/** What the browser can do with a file. */
export interface PictureDoors {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files: File[] }) => Promise<void>;
  save: (file: File) => void;
}

/** This browser's own. Each stays bound to `navigator`: taken off it, `share` throws "Illegal invocation". */
export const browserDoors = (): PictureDoors => ({
  canShare: navigator.canShare?.bind(navigator),
  share: navigator.share?.bind(navigator),
  save: saveFile,
});

export function canSharePicture(file: File, doors: PictureDoors): boolean {
  return doors.share !== undefined && (doors.canShare?.({ files: [file] }) ?? false);
}

/** Call it in the press itself: Safari refuses a window that opens after a wait. */
export async function sharePicture(file: File, doors: PictureDoors): Promise<SharePictureOutcome> {
  if (canSharePicture(file, doors)) {
    try {
      await doors.share?.({ files: [file] });
      return 'shared';
    } catch (error) {
      if ((error as Error).name === 'AbortError') return 'closed';
      // Any other fault of the window: the picture is saved, so that she still has it.
    }
  }
  try {
    doors.save(file);
    return 'saved';
  } catch {
    return 'failed';
  }
}
