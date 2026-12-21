import { redirect } from "next/navigation";

export default function WorkspacePage({ params }) {
  redirect(`/dashboard/${encodeURIComponent(params.slug)}/knowledge`);
}
