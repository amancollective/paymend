import { redirect } from "next/navigation";
import { currentUser, hasAnyUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** No public home page: Paymend runs for one business. Send people where they need to go. */
export default async function Home() {
  if (await currentUser()) redirect("/app");
  redirect((await hasAnyUser()) ? "/login" : "/signup");
}
