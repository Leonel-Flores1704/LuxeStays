import { notFound } from "next/navigation";
import { MenuDemo } from "@/components/MenuRestaurante";

export default function MenuDemoPage() {
  if (process.env.NODE_ENV !== "development") notFound();
  return <MenuDemo />;
}
