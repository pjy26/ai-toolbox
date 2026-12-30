import type { Metadata } from "next";
import { CompanionSpace } from "@/components/companion-space";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function SpaceLayout({ children }: { children: React.ReactNode }) {
  return <CompanionSpace>{children}</CompanionSpace>;
}
