import { ArrowLeft } from 'lucide-react';

export type LegalPageId = 'terms' | 'disclaimer' | 'dmca';

interface LegalPageProps {
  page: LegalPageId;
  onSelectLegalPage: (page: LegalPageId) => void;
  onBackHome: () => void;
}

const LEGAL_TABS: Array<{ id: LegalPageId; label: string; href: string }> = [
  { id: 'terms', label: 'Terms of Service', href: '/terms' },
  { id: 'disclaimer', label: 'Disclaimer', href: '/disclaimer' },
  { id: 'dmca', label: 'DMCA Policy', href: '/dmca' },
];

export function LegalPage({ page, onSelectLegalPage, onBackHome }: LegalPageProps) {
  return (
    <section
      id={`legal-${page}`}
      aria-labelledby="legal-page-heading"
      className="mx-auto max-w-[1440px] px-4 py-8 sm:px-6 lg:px-8"
    >
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-[#27272A] bg-[#111114] px-4 py-2 text-xs font-medium text-[#D4D4D8] hover:border-[#E6A93C] hover:text-[#FAFAFA] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Back to Home</span>
          </button>

          <nav
            aria-label="Legal documents navigation"
            className="flex flex-wrap items-center gap-1 rounded-xl border border-[#27272A] bg-[#111114] p-1"
          >
            {LEGAL_TABS.map((tab) => {
              const active = tab.id === page;
              return (
                <a
                  key={tab.id}
                  href={tab.href}
                  onClick={(e) => {
                    e.preventDefault();
                    onSelectLegalPage(tab.id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`min-h-[40px] inline-flex items-center rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-[#E6A93C] text-[#0A0A0C] font-semibold'
                      : 'text-[#A1A1AA] hover:text-[#FAFAFA]'
                  }`}
                >
                  {tab.label}
                </a>
              );
            })}
          </nav>
        </div>

        <article className="select-text rounded-2xl border border-[#27272A] bg-[#111114] p-6 sm:p-10">
          <div className="border-b border-[#27272A] pb-6">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA]">
              <span className="font-medium text-[#E6A93C]">Temple Cinema</span>
              <span aria-hidden="true">·</span>
              <span>templesolosmovies.com</span>
              <span aria-hidden="true">·</span>
              <span>Last updated: November 20, 2026</span>
            </div>

            <h1
              id="legal-page-heading"
              className="mt-3 font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#FAFAFA]"
            >
              {page === 'terms'
                ? 'Terms of Service'
                : page === 'disclaimer'
                  ? 'Disclaimer'
                  : 'DMCA & Copyright Policy'}
            </h1>
          </div>

          {page === 'terms' && (
            <div className="mt-6 space-y-6 text-sm sm:text-[15px] leading-relaxed text-[#D4D4D8]">
              <p className="text-[#FAFAFA]">
                By using Temple Cinema (&quot;we&quot;, &quot;the Site&quot;), you agree to these terms. If you disagree, please stop using the Site.
              </p>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  1. What we do.
                </h2>
                <p>
                  Temple Cinema provides movie information, embedded trailers, user reviews, and links to third-party platforms. We do not host, stream, or sell films.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  2. Intellectual property.
                </h2>
                <p>
                  All movie titles, posters, trailers, images, and trademarks belong to their respective owners and are used for information and promotion. Our own original text, design, and logo belong to Temple Cinema and may not be copied without permission.
                </p>
              </div>

              <div className="space-y-3 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  3. User reviews and comments.
                </h2>
                <p>You are responsible for what you post. You agree not to post:</p>
                <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D8]">
                  <li>Content you don&apos;t own or have permission to use</li>
                  <li>Pirated links, copyrighted material, or spoilers without warning</li>
                  <li>Hate speech, threats, harassment, or illegal content</li>
                  <li>Spam or advertising</li>
                </ul>
                <p>
                  By posting, you give us a non-exclusive right to display your review on the Site. We may edit or remove any content at our discretion.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  4. Third-party links.
                </h2>
                <p>
                  We are not responsible for the content, accuracy, or legality of external websites or platforms we link to. Use them at your own risk.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  5. No warranties.
                </h2>
                <p>
                  The Site is provided &quot;as is.&quot; We do not guarantee that information is accurate, complete, or always available.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  6. Limitation of liability.
                </h2>
                <p>
                  To the fullest extent allowed by law, Temple Cinema is not liable for any loss or damage arising from your use of the Site or linked sites.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  7. Copyright complaints.
                </h2>
                <p>
                  See our{' '}
                  <a
                    href="/dmca"
                    onClick={(e) => {
                      e.preventDefault();
                      onSelectLegalPage('dmca');
                    }}
                    className="text-[#E6A93C] underline underline-offset-4 hover:text-[#F5C563] transition-colors"
                  >
                    DMCA &amp; Copyright Policy
                  </a>
                  .
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  8. Changes and governing law.
                </h2>
                <p>
                  We may update these terms at any time. These terms are governed by the laws of the Federal Republic of Nigeria.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  9. Contact
                </h2>
                <p>
                  <a
                    href="mailto:templecinema.legal@gmail.com"
                    className="text-[#E6A93C] underline underline-offset-4 hover:text-[#F5C563] transition-colors"
                  >
                    templecinema.legal@gmail.com
                  </a>
                </p>
              </div>
            </div>
          )}

          {page === 'disclaimer' && (
            <div className="mt-6 space-y-6 text-sm sm:text-[15px] leading-relaxed text-[#D4D4D8]">
              <p className="text-[#FAFAFA]">
                The information on Temple Cinema is for general entertainment and informational purposes only.
              </p>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  No hosting of films.
                </h2>
                <p>
                  We do not host, upload, or stream any full-length movies. Any links lead to third-party platforms we do not own or control.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Trademarks.
                </h2>
                <p>
                  All movie names, logos, posters, and trailers are the property of their owners. Temple Cinema is not affiliated with or endorsed by any studio, distributor, or streaming service unless stated.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Accuracy.
                </h2>
                <p>
                  We try to keep information current, but release dates, cast details, and availability may change. We make no guarantee of accuracy.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  User opinions.
                </h2>
                <p>
                  Reviews and comments reflect the views of their authors, not Temple Cinema.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  External links.
                </h2>
                <p>
                  We are not responsible for the content, safety, or legality of external sites.
                </p>
              </div>

              <div className="border-t border-[#27272A]/80 pt-5">
                <p>
                  If you believe something on our Site infringes your rights, please contact us at{' '}
                  <a
                    href="mailto:templecinema.legal@gmail.com"
                    className="text-[#E6A93C] underline underline-offset-4 hover:text-[#F5C563] transition-colors"
                  >
                    templecinema.legal@gmail.com
                  </a>
                </p>
              </div>
            </div>
          )}

          {page === 'dmca' && (
            <div className="mt-6 space-y-6 text-sm sm:text-[15px] leading-relaxed text-[#D4D4D8]">
              <p className="text-[#FAFAFA]">
                Temple Cinema respects the intellectual property rights of others. We do not host or stream full-length films. Our site provides movie information, embedded trailers, user reviews, and links to third-party platforms. All trademarks, posters, and media belong to their respective owners. We also respect the Nigerian Copyright Act 2022.
              </p>

              <div className="space-y-3 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Filing a Takedown Notice
                </h2>
                <p>
                  If you believe content on Temple Cinema infringes your copyright, send a written notice to{' '}
                  <a
                    href="mailto:templecinema.legal@gmail.com"
                    className="text-[#E6A93C] underline underline-offset-4 hover:text-[#F5C563] transition-colors"
                  >
                    templecinema.legal@gmail.com
                  </a>{' '}
                  with:
                </p>
                <ul className="list-disc pl-5 space-y-1.5 text-[#D4D4D8]">
                  <li>Your name, address, phone number, and email.</li>
                  <li>A description of the copyrighted work you claim is infringed.</li>
                  <li>The exact URL(s) of the content on our site you want removed.</li>
                  <li>A statement that you have a good-faith belief the use is not authorized by the copyright owner, its agent, or the law.</li>
                  <li>A statement, under penalty of perjury, that the information is accurate and you are the owner or authorized to act on the owner&apos;s behalf.</li>
                  <li>Your physical or electronic signature.</li>
                </ul>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  What We Do
                </h2>
                <p>
                  Upon receiving a valid notice, we will promptly remove or disable access to the content and may notify the user who posted it.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Counter-Notice
                </h2>
                <p>
                  If you believe your content was removed by mistake, you may send a counter-notice to the same email with your contact details, the removed content&apos;s location, a statement under penalty of perjury that you believe it was removed in error, and your signature. We may restore the content within 10 to 14 business days unless the complainant files a court action.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Repeat Infringers
                </h2>
                <p>
                  We will suspend or ban users who repeatedly infringe copyright.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#27272A]/80 pt-5">
                <h2 className="font-display text-base font-semibold text-[#FAFAFA]">
                  Third-Party Links and Embeds
                </h2>
                <p>
                  Temple Cinema does not control or host third-party websites or videos linked or embedded on our site, and is not responsible for their content.
                </p>
              </div>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}
