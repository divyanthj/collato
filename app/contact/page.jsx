import Link from "next/link";
import appConfig from "@/config/app";
import { ContactForm } from "@/components/contact-form";

export const metadata = {
  title: `Contact | ${appConfig.appName}`,
  description: `Contact ${appConfig.appName} with your questions or feedback.`,
};

export default function ContactPage() {
  return (
    <main className="min-h-screen px-5 py-10 sm:py-14">
      <section className="mx-auto max-w-2xl">
        <div className="simple-panel p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="section-kicker">Contact</p>
              <h1 className="mt-2 text-3xl font-semibold text-neutral">Get in touch</h1>
              <p className="mt-4 max-w-2xl text-sm leading-7 text-base-content/72">
                Need help joining your team, recording an update, or finding your workspace? Tell us what happened and we’ll help. Please leave out passwords and private project details.
              </p>
            </div>
            <Link href="/" className="btn btn-outline btn-sm">
              Back to site
            </Link>
          </div>

          <div className="mt-7">
            <ContactForm />
          </div>
        </div>
      </section>
    </main>
  );
}
