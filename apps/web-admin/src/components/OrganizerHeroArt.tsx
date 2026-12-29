import Image from 'next/image';

/**
 * The picture of the organizer's sign-in pages: the Live page, the scoring pad and the seal.
 * Real screens with invented people, in English in both languages.
 */
export function OrganizerHeroArt() {
  return (
    <Image
      src="/brand/Login_logo.png"
      alt=""
      width={1344}
      height={960}
      className="mx-auto mb-8 h-auto w-full max-w-md"
      priority
    />
  );
}
