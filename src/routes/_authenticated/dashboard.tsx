import { createFileRoute } from '@tanstack/react-router';
import { useSuspenseQuery } from '@tanstack/react-query';
import { Dashboard } from '@/features/outreach/dashboard';
import { workspaceOptions,pageHead } from '@/features/outreach/data';
export const Route=createFileRoute('/_authenticated/dashboard')({head:()=>pageHead('Dashboard'),loader:({context})=>context.queryClient.ensureQueryData(workspaceOptions()),component:Page});
function Page(){const {data}=useSuspenseQuery(workspaceOptions());return <Dashboard data={data}/>;}
