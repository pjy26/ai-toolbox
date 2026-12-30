import type { Metadata } from "next";
import LoginForm from "./LoginForm";

export const metadata: Metadata = {
  title: "Sign in · Amavey",
};

export default function LoginPage() {
  return <LoginForm />;
}
