import { createFileRoute, redirect } from '@tanstack/react-router';
import { pageHead } from '@/features/outreach/data';

export const Route = createFileRoute('/')({
  head: () => pageHead('Dashboard'),
  beforeLoad: () => { throw redirect({ to: '/dashboard' }); },
});
