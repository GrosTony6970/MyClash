import type { Metadata } from 'next';
import { titled } from '@/lib/page-metadata';
import { NoNetwork } from './NoNetwork';

/**
 * "No network": the page the service worker shows in place of one that did not come. It keeps this page at
 * install and shows it under the address that was asked, so nothing here reads `/offline` or its params.
 */
const title = titled('publicApp.noNetwork.title');

export async function generateMetadata(): Promise<Metadata> {
  // No page of the site for a search engine.
  return { ...(await title()), robots: { index: false } };
}

export default function NoNetworkPage() {
  return <NoNetwork />;
}
