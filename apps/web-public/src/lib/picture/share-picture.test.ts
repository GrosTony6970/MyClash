import { afterEach, describe, expect, it, vi } from 'vitest';
import { canSharePicture, sharePicture, sharesPictures, type PictureDoors } from './share-picture';

const CARD = new File(['a card'], 'myclash-recap-2.png', { type: 'image/png' });

/** A phone that shares files. */
const doors = () => ({
  canShare: vi.fn<Required<PictureDoors>['canShare']>(() => true),
  share: vi.fn<Required<PictureDoors>['share']>(() => Promise.resolve()),
  save: vi.fn<PictureDoors['save']>(),
});
const fault = (name: string) => Object.assign(new Error(name), { name });

describe('a card that is shared', () => {
  it('is the same file, alone: no address and no words beside it', async () => {
    const phone = doors();
    await expect(sharePicture(CARD, phone)).resolves.toBe('shared');
    expect(phone.share.mock.calls).toEqual([[{ files: [CARD] }]]);
    expect(phone.share.mock.calls[0]![0].files[0]).toBe(CARD);
    expect(phone.save).not.toHaveBeenCalled();
  });

  it('opens the window in the same turn as the press: Safari refuses it after a wait', () => {
    const phone = doors();
    void sharePicture(CARD, phone);
    expect(phone.share).toHaveBeenCalledTimes(1);
  });

  it('is not saved when the person closes the window', async () => {
    const phone = doors();
    phone.share.mockRejectedValue(fault('AbortError'));
    await expect(sharePicture(CARD, phone)).resolves.toBe('closed');
    expect(phone.save).not.toHaveBeenCalled();
  });

  it('is saved when the window fails for another reason', async () => {
    const phone = doors();
    phone.share.mockRejectedValue(fault('NotAllowedError'));
    await expect(sharePicture(CARD, phone)).resolves.toBe('saved');
    expect(phone.save.mock.calls).toEqual([[CARD]]);
  });
});

describe('a browser that shares no file', () => {
  it.each([
    ['says so', { canShare: () => false }],
    ['cannot be asked', { canShare: undefined }],
    ['has no window', { share: undefined }],
  ])('and %s saves the card', async (_, over) => {
    const { save, share, ...phone } = doors();
    const browser = { ...phone, share, save, ...over };
    expect(canSharePicture(CARD, browser)).toBe(false);
    await expect(sharePicture(CARD, browser)).resolves.toBe('saved');
    expect(save.mock.calls).toEqual([[CARD]]);
    expect(share).not.toHaveBeenCalled();
  });

  it('is asked about this very file', () => {
    const phone = doors();
    expect(canSharePicture(CARD, phone)).toBe(true);
    expect(phone.canShare.mock.calls).toEqual([[{ files: [CARD] }]]);
  });
});

describe('before the first picture is there', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('this browser is asked about a picture all the same', () => {
    const canShare = vi.fn(({ files }: { files: File[] }) => files[0]!.type === 'image/png');
    vi.stubGlobal('navigator', { canShare, share: () => Promise.resolve() });
    expect(sharesPictures()).toBe(true);
    expect(sharesPictures(CARD)).toBe(true);
    expect(canShare.mock.lastCall![0].files).toEqual([CARD]);
    vi.stubGlobal('navigator', { canShare });
    expect(sharesPictures()).toBe(false);
  });
});

it('a card that cannot be saved either is said to have failed', async () => {
  const phone = doors();
  phone.save.mockImplementation(() => {
    throw fault('NotSupportedError');
  });
  await expect(sharePicture(CARD, { ...phone, canShare: undefined })).resolves.toBe('failed');
});
