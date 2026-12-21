import Link from "next/link";
import { logout } from "@/app/(public)/login/actions";
import { roleLabel } from "@/lib/access";
import { requireUser } from "@/lib/auth";
import { isShiftGuest, readShiftPass } from "@/lib/shift-guest";
import { unreadThreadCount } from "@/lib/messages";
import { NavLinks } from "./nav-links";

export const dynamic = "force-dynamic";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser({ allowPasswordChange: true, allowClinicalManager: true });
  const supervisor = user.role === "supervisor";
  const clinical = user.role === "clinical_manager";
  const pass = isShiftGuest(user) ? await readShiftPass() : null;
  const unread = clinical ? 0 : await unreadThreadCount(user);
  const links = clinical ? [{ href: "/shift", label: "Today's shift" }] : [
    { href: "/dashboard", label: "Home" },
    ...(supervisor ? [{ href: "/intake-queue", label: "Intake queue" }, { href: "/clients", label: "All clients" }] : []),
    ...(supervisor ? [{ href: "/schedule", label: "Shift schedule" }] : []),
    { href: "/resources", label: "Resources" },
    { href: "/messages", label: "Messages", badge: unread },
    ...(supervisor ? [{ href: "/reports", label: "Reports" }, { href: "/team", label: "Team" }, { href: "/notes", label: "Notes" }, { href: "/audit", label: "Audit log" }, { href: "/setup", label: "Setup check" }] : []),
  ];
  return (
    <div className="min-h-screen">
      <header className="no-print border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href={clinical ? "/shift" : "/dashboard"} className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-600 text-sm font-bold text-white">CC</div>
            <span className="font-semibold text-stone-800">ConnectCare</span>
          </Link>
          <NavLinks links={links} />
          <div className="ml-auto flex items-center gap-3 text-sm">
            {pass ? (
              <span className="text-stone-600">
                {pass.name} <span className="text-stone-400">(Clinical manager, shift code)</span>
              </span>
            ) : (
              <Link href="/account/password" className="text-stone-600 hover:underline">
                {user.name} <span className="text-stone-400">({roleLabel(user.role)})</span>
              </Link>
            )}
            <form action={logout}>
              <button className="text-stone-600 underline hover:text-stone-900">Sign out</button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
