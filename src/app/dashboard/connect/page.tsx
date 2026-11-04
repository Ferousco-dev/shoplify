import { redirect } from "next/navigation";

/**
 * Connecting a store happens on /connect, outside the dashboard shell.
 *
 * Kept as a redirect rather than deleted: the sidebar, Stores and older links
 * all point here, and a 404 on the way to signing in is a bad place to send
 * someone.
 */
export default function LegacyConnectRedirect() {
  redirect("/connect");
}
