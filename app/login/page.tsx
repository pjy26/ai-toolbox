import type { Metadata } from "next";
import LoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Sign in · Amara",
};

export default function LoginPage() {
  return <LoginForm />;
}
