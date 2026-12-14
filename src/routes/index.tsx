import { createFileRoute } from '@tanstack/react-router';
import { Dashboard } from '@/features/outreach/dashboard';
import { pageHead } from '@/features/outreach/data';
export const Route=createFileRoute('/')({head:()=>pageHead('Dashboard'),component:Index});
function Index(){return <Dashboard guest/>;}
