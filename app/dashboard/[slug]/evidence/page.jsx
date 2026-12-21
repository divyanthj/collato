import { redirect } from "next/navigation";

export default function LegacyWorkspacePage({ params }) {
  redirect(`/dashboard/${encodeURIComponent(params.slug)}/knowledge`);
}
