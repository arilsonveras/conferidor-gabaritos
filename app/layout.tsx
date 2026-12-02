import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Conferidor de Gabaritos",
  description: "Encontre provas oficiais, confira suas respostas e acompanhe seu desempenho.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="pt-BR"><body>{children}</body></html>;
}
