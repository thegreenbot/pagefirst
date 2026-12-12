import Link from "next/link";
import type { ReactNode } from "react";
import { AccountMenu } from "@/components/account-menu";
import { BrandLink } from "@/components/brand-link";

export type AppNavigation = {
  active?: "pages" | "orgs" | "speed" | "dev" | "plan" | "sandbox" | "admin";
  homeHref: string;
  loginHref: string;
  signedIn: boolean;
  admin: boolean;
  showLogout: boolean;
};

export function AppHeaderView({ navigation, context, children }: {
  navigation: AppNavigation;
  context?: ReactNode;
  children?: ReactNode;
}) {
  const { active, homeHref, loginHref, signedIn } = navigation;
  const sandbox = active === "sandbox";
  const width = context ? "max-w-6xl" : "max-w-5xl";
  const link = "inline-flex min-h-10 items-center whitespace-nowrap rounded-sm px-2 text-ink-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green";

  return (
    <header className="sticky top-0 z-30 border-b border-rule bg-paper">
      <div className={`mx-auto flex ${width} flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:gap-x-5 sm:px-5`}>
        <BrandLink
          href={homeHref}
          prefetch={false}
          className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-green"
        />
        {context ? <div className="order-last min-w-0 basis-full pb-1 sm:order-none sm:flex-1 sm:basis-auto sm:pb-0">{context}</div> : null}
        <nav className="ml-auto flex shrink-0 items-center gap-1 text-sm" aria-label="App navigation">
          <Link
            href="/sandbox"
            prefetch={false}
            aria-current={sandbox ? "page" : undefined}
            className={`${link}${sandbox ? " bg-paper-2 font-medium text-green" : ""}`}
          >
            Sandbox
          </Link>
          {signedIn ? (
            <AccountMenu active={active} admin={navigation.admin} showLogout={navigation.showLogout} />
          ) : (
            <a href={loginHref} className={link}>Login</a>
          )}
        </nav>
      </div>
      {children}
    </header>
  );
}
