/**
 * The site root: sends signed-in staff to the orders, everyone else to the sign-in page.
 */
import { redirect } from 'next/navigation';

import { currentStaff } from '../lib/host';

/** Redirects; renders nothing itself. */
export default async function Home() {
  redirect((await currentStaff()) ? '/orders' : '/login');
}
