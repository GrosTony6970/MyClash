import { redirect } from 'next/navigation';

/** The bare address: `/dashboard` sends a signed-in reader to their club, anybody else to sign in. */
export default function HomePage() {
  redirect('/dashboard');
}
