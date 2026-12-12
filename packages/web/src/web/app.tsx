import { Route, Switch, Link, useLocation } from "wouter";
import { lazy, Suspense, useEffect } from "react";
import { Provider, useServiceVisibility } from "./components/provider";
import PageTransition from "./components/PageTransition";
import { usePageTitle } from "./hooks/usePageTitle";
import { PAGE_TITLE } from "../shared/site-title";
import Layout from "./components/Layout";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type {
  PolicyKind,
  PolicyLanguage,
} from "../shared/policy-content";
import { PublicAnalytics } from "./components/PublicAnalytics";
import { JaPhrases } from "./components/JaPhrases";
import { useQuery } from "@tanstack/react-query";
import { api, jsonOrThrow } from "./lib/api";
import { siteDesignFrom } from "./lib/book";
import { EXHIBITION_NAV_LABEL, exhibitionDisplayTitle, publicExhibitions } from "../shared/exhibitions";
import { isServiceOwnerSite } from "../shared/service-visibility";
import { FILM_PATH, FILM_TITLE } from "../shared/film";
import { isRollId, normalizeSerial } from "../shared/oneframe";
import { usesAkiEdition } from "./components/develop/aki-edition";
import { VolumeGate } from "./components/volume/VolumeGate";
import type { TokyoLang } from "../shared/tokyo-shoot";

// Lazy-load all pages — only the shell is eagerly loaded
const TopPage = lazy(() => import("./pages/top"));
const GalleryPage = lazy(() => import("./pages/gallery"));
const SeriesListPage = lazy(() => import("./pages/series"));
const SeriesDetailPage = lazy(() => import("./pages/series-detail"));
const PhotoDetailPage = lazy(() => import("./pages/photo-detail"));
const ProfilePage = lazy(() => import("./pages/profile"));
const ContactPage = lazy(() => import("./pages/contact"));
const PolicyPage = lazy(() => import("./pages/policy"));
const DevelopListPage = lazy(() => import("./pages/develop-list"));
const DevelopInfoPage = lazy(() => import("./pages/develop-info"));
const WorksPage = lazy(() => import("./pages/works"));
const ExhibitionListPage = lazy(() => import("./pages/exhibition-list"));
const TokyoPage = lazy(() => import("./pages/tokyo"));
const FilmPage = lazy(() => import("./pages/film"));
const OneframePage = lazy(() => import("./pages/oneframe"));
const ServicePage = lazy(() => import("./pages/service"));
const PortfolioGuidePage = lazy(() => import("./pages/portfolio-guide"));
const ServiceConsultPage = lazy(() => import("./pages/service-consult"));
const ServiceStartPage = lazy(() => import("./pages/service-start"));
const AdminLoginPage = lazy(() => import("./pages/admin-login"));
const AdminPdfPage = lazy(() => import("./pages/admin-pdf"));
const AdminPagesPage = lazy(() => import("./pages/admin-pages"));
const AdminWordsPage = lazy(() => import("./pages/admin-words"));
const AdminPage = lazy(() => import("./pages/admin"));
const AdminDemoPage = lazy(() => import("./pages/admin-demo"));

function TitledRoute({
  title,
  english = false,
  children,
}: {
  title?: string;
  /** 英語URLのページ。題を英語だけにする（shared/site-title.ts）。 */
  english?: boolean;
  children: React.ReactNode;
}) {
  usePageTitle(title, english);
  return <>{children}</>;
}

const PageFallback = () => <div className="h-screen w-full" />;

function ServiceVisibilityGate({ children }: { children: React.ReactNode }) {
  const [, navigate] = useLocation();
  const { isResolved, showService } = useServiceVisibility();

  useEffect(() => {
    if (isResolved && !showService) navigate("/", { replace: true });
  }, [isResolved, navigate, showService]);

  if (!isResolved || !showService) return <PageFallback />;
  return <>{children}</>;
}

function LegacyPortfolioKitRedirect({ to }: { to: string }) {
  const [, navigate] = useLocation();

  useEffect(() => {
    navigate(to, { replace: true });
  }, [navigate, to]);

  return <PageFallback />;
}

function PublicPolicyRoute({
  kind,
  language,
  title,
}: {
  kind: PolicyKind;
  language: PolicyLanguage;
  title: string;
}) {
  const page = (
    <Layout>
      <PageTransition>
        <TitledRoute title={title} english={language === "en"}>
          <Suspense fallback={<PageFallback />}>
            <PolicyPage kind={kind} language={language} />
          </Suspense>
        </TitledRoute>
      </PageTransition>
    </Layout>
  );
  return page;
}

function NotFoundPage() {
  return (
    <TitledRoute title="Not Found">
      {/* 2026-09-29: 薄い巨大な「404」・大文字の英字・飾りの線をやめ、何が起きたかと次の行き先だけを。 */}
      <section className="max-w-2xl mx-auto site-page py-28 md:py-40 min-h-[60vh] flex flex-col justify-center">
        <h1 className="text-xl md:text-2xl leading-relaxed text-[var(--foreground)]">
          ページが見つかりませんでした
        </h1>
        <p
          className="mt-4 text-[rgba(var(--foreground-rgb),0.72)]"
          style={{ fontSize: "max(0.875rem, var(--body-size, 0.875rem))", lineHeight: 1.9 }}
        >
          <JaPhrases>お探しのページは存在しないか、移動した可能性があります。</JaPhrases><span lang="en" className="block mt-1">Page not found (404).</span>
        </p>
        <p className="mt-8 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <Link to="/" className="inline-flex min-h-11 items-center underline underline-offset-4">
            トップへ戻る
          </Link>
          <Link to="/gallery" className="inline-flex min-h-11 items-center underline underline-offset-4">
            すべての写真を見る
          </Link>
        </p>
      </section>
    </TitledRoute>
  );
}

/**
 * 新しい構成（siteDesign = "develop"）にだけ在るページ。今までの構成のサイトでは
 * 今までどおり「見つかりませんでした」を出す（サーバーも 404 を返す）。
 */
function DevelopRoute({ title, children }: { title: string; children: React.ReactNode }) {
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  if (isLoading) return <PageFallback />;
  if (siteDesignFrom(data?.siteDesign) !== "develop") return <NotFoundPage />;
  return (
    <PageTransition>
      <TitledRoute title={title}>
        <Suspense fallback={<PageFallback />}>{children}</Suspense>
      </TitledRoute>
    </PageTransition>
  );
}

/**
 * 展示の欄（2026-11-10、shared/exhibitions.ts）。slug があればその展示のページ、無ければ一覧。
 * 公開中の展示が無いサイト・無い slug は「見つかりませんでした」（サーバーも 404 を返す）。
 * 1件のページは、トップと同じ組み立てを使う（pages/top.tsx）。
 */
function ExhibitionRoute({ slug }: { slug?: string }) {
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  if (isLoading) return <PageFallback />;
  const shows = publicExhibitions(data, window.location.hostname);
  const show = slug ? shows.find((entry) => entry.slug === slug) : undefined;
  if (shows.length === 0 || (slug && !show)) return <NotFoundPage />;
  return (
    <PageTransition>
      <TitledRoute title={show ? exhibitionDisplayTitle(show) : EXHIBITION_NAV_LABEL}>
        <Suspense fallback={<PageFallback />}>
          {slug ? <TopPage key={slug} exhibitionSlug={slug} /> : <ExhibitionListPage />}
        </Suspense>
      </TitledRoute>
    </PageTransition>
  );
}

/**
 * 東京の旅行者向け撮影プラン（2026-11-12、shared/tokyo-shoot.ts）。オーナー本人のサイトにだけ在る。
 * Portfolio Kit を買った人のサイトでは「見つかりませんでした」（サーバーも 404 を返す）。
 * 題は言語ごとにページの中で付ける（サーバーと同じ式）。
 */
function TokyoRoute({ language }: { language: TokyoLang }) {
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  if (isLoading) return <PageFallback />;
  if (!isServiceOwnerSite(data?.siteUrl, window.location.hostname))
    return (
      <Layout>
        <NotFoundPage />
      </Layout>
    );
  // サイトのメニュー・帯・フッター（Layout）は付けない。この1枚で閉じる（pages/tokyo.tsx の説明）。
  return (
    <PageTransition>
      <Suspense fallback={<PageFallback />}>
        <TokyoPage language={language} />
      </Suspense>
    </PageTransition>
  );
}

/**
 * FILM（2026-12-09、shared/film.ts）。江口秋の版にだけ在る。ほかのサイトでは
 * 「見つかりませんでした」（サーバーも 404 を返す）。
 * 在るかどうかは、枠（Layout が AkiFrame を出す条件）と同じ式で決める。枠の無いところに中身だけ出さない。
 */
function FilmRoute() {
  const { data, isLoading } = useQuery({
    queryKey: ["settings"],
    queryFn: async () => jsonOrThrow(await api.settings.$get()),
  });
  if (isLoading) return <PageFallback />;
  if (!usesAkiEdition(data, FILM_PATH, window.location.hostname)) return <NotFoundPage />;
  return (
    <PageTransition>
      <TitledRoute title={FILM_TITLE}>
        <Suspense fallback={<PageFallback />}>
          <FilmPage />
        </Suspense>
      </TitledRoute>
    </PageTransition>
  );
}

/**
 * ひとコマ東京（2026-12-12、shared/oneframe.ts）。ラインナップ `/roll/01` と QR の先 `/f/<番号札>`。
 * サイトのメニュー・帯・フッター（Layout）は付けない。公開中のロールでなければ「見つかりませんでした」
 * （管理画面にログインしている持ち主には、組む・公開する画面が出る）。題はページの中で、在るときだけ付ける。
 */
function OneframeRoute({ roll, serial }: { roll?: string; serial?: string }) {
  return (
    <PageTransition>
      <Suspense fallback={<PageFallback />}>
        <OneframePage
          roll={roll}
          serial={serial}
          notFound={
            <Layout>
              <NotFoundPage />
            </Layout>
          }
        />
      </Suspense>
    </PageTransition>
  );
}

function App() {
  return (
    <Provider>
      <PublicAnalytics />
      <ErrorBoundary>
        {/* 新しい形「一冊の写真集」の下書き（2026-12-11）。`?design=volume` で開き、管理画面にログインしている人にだけ見える。 */}
        <VolumeGate>
        <Switch>
          {/* Admin — no layout */}
          <Route path="/admin/demo">
            <Suspense fallback={<PageFallback />}>
              <TitledRoute title="Admin Demo">
                <AdminDemoPage />
              </TitledRoute>
            </Suspense>
          </Route>
          <Route path="/admin/login">
            <Suspense fallback={<PageFallback />}>
              <TitledRoute title="Admin Login">
                <AdminLoginPage />
              </TitledRoute>
            </Suspense>
          </Route>
          <Route path="/admin/pages"><Suspense fallback={<PageFallback />}><TitledRoute title="ページの写真"><AdminPagesPage /></TitledRoute></Suspense></Route>
          <Route path="/admin/words"><Suspense fallback={<PageFallback />}><TitledRoute title="言葉を付ける"><AdminWordsPage /></TitledRoute></Suspense></Route>
          <Route path="/admin/pdf"><Suspense fallback={<PageFallback />}><TitledRoute title="PDF作品集"><AdminPdfPage /></TitledRoute></Suspense></Route>
          <Route path="/admin">
            <Suspense fallback={<PageFallback />}>
              <TitledRoute title="Admin">
                <AdminPage />
              </TitledRoute>
            </Suspense>
          </Route>
          {/* Portfolio */}
          <Route path="/gallery">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.gallery}>
                  <Suspense fallback={<PageFallback />}>
                    <GalleryPage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          {/* 写真1枚ぶんの着地ページ。ここが無いと `/photo/:id` はサーバで
              実在確認できても、クライアント側に何も描かれない。 */}
          <Route path="/photo/:id">
            <Layout>
              <PageTransition>
                <Suspense fallback={<PageFallback />}>
                  <PhotoDetailPage />
                </Suspense>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/series/:slug">
            <Layout>
              <PageTransition>
                <Suspense fallback={<PageFallback />}>
                  <SeriesDetailPage />
                </Suspense>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/series">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.series}>
                  <Suspense fallback={<PageFallback />}>
                    <SeriesListPage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          {/* Work の棚（2026-08-30）。シリーズと同じ部品に棚だけ渡す。
              詳細は `/series/:slug` と同じ部品で、戻り先だけ棚に合わせる。 */}
          <Route path="/work/:slug">
            <Layout>
              <PageTransition>
                <Suspense fallback={<PageFallback />}>
                  <SeriesDetailPage />
                </Suspense>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/work">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.work}>
                  <Suspense fallback={<PageFallback />}>
                    <SeriesListPage kind="work" />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          {/* 新しい構成の扉（2026-10-10）。 */}
          <Route path="/portrait">
            <Layout>
              <DevelopRoute title="Portrait">
                <DevelopListPage kind="portrait" />
              </DevelopRoute>
            </Layout>
          </Route>
          <Route path="/life">
            <Layout>
              <DevelopRoute title="Life">
                <DevelopListPage kind="life" />
              </DevelopRoute>
            </Layout>
          </Route>
          <Route path="/works">
            <Layout>
              <DevelopRoute title="Works">
                <WorksPage />
              </DevelopRoute>
            </Layout>
          </Route>
          <Route path="/info">
            <Layout>
              <DevelopRoute title="Info">
                <DevelopInfoPage />
              </DevelopRoute>
            </Layout>
          </Route>
          <Route path="/exhibition/:slug">
            {(params) => (
              <Layout>
                <ExhibitionRoute slug={params.slug} />
              </Layout>
            )}
          </Route>
          <Route path="/exhibition">
            <Layout>
              <ExhibitionRoute />
            </Layout>
          </Route>
          {/* 東京の撮影プラン。住所は shared/tokyo-shoot.ts の TOKYO_PATHS と同じ（経路の見張りが読めるよう、ここは文字で書く）。 */}
          <Route path="/tokyo/en">
            <TokyoRoute language="en" />
          </Route>
          <Route path="/tokyo/ja">
            <TokyoRoute language="ja" />
          </Route>
          <Route path="/tokyo">
            <TokyoRoute language="zh-Hant" />
          </Route>
          <Route path="/roll/:roll">
            {(params) => (isRollId(params.roll) ? <OneframeRoute roll={params.roll} /> : <Layout><NotFoundPage /></Layout>)}
          </Route>
          <Route path="/f/:serial">
            {(params) => {
              const serial = normalizeSerial(params.serial);
              return serial ? <OneframeRoute serial={serial} /> : <Layout><NotFoundPage /></Layout>;
            }}
          </Route>
          <Route path="/film">
            <Layout>
              <FilmRoute />
            </Layout>
          </Route>
          <Route path="/about">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.about}>
                  <Suspense fallback={<PageFallback />}>
                    <ProfilePage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/profile">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.about}>
                  <Suspense fallback={<PageFallback />}>
                    <ProfilePage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/contact">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.contact}>
                  <Suspense fallback={<PageFallback />}>
                    <ContactPage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/en/about">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.about} english>
                  <Suspense fallback={<PageFallback />}>
                    <ProfilePage language="en" />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/en/contact">
            <Layout>
              <PageTransition>
                <TitledRoute title={PAGE_TITLE.contactEn} english>
                  <Suspense fallback={<PageFallback />}>
                    <ContactPage language="en" />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          <Route path="/privacy/en">
            <PublicPolicyRoute
              kind="privacy"
              language="en"
              title={PAGE_TITLE.privacyEn}
            />
          </Route>
          <Route path="/privacy">
            <PublicPolicyRoute
              kind="privacy"
              language="ja"
              title={PAGE_TITLE.privacy}
            />
          </Route>
          <Route path="/terms/en">
            <PublicPolicyRoute
              kind="terms"
              language="en"
              title={PAGE_TITLE.termsEn}
            />
          </Route>
          <Route path="/terms">
            <PublicPolicyRoute
              kind="terms"
              language="ja"
              title={PAGE_TITLE.terms}
            />
          </Route>
          <Route path="/service/start/en">
            <LegacyPortfolioKitRedirect to="/start/en" />
          </Route>
          <Route path="/service/en">
            <LegacyPortfolioKitRedirect to="/portfolio-kit/en" />
          </Route>
          <Route path="/service/start">
            <LegacyPortfolioKitRedirect to="/portfolio-kit/start" />
          </Route>
          <Route path="/service">
            <LegacyPortfolioKitRedirect to="/portfolio-kit" />
          </Route>
          <Route path="/portfolio-kit/consult">
            <ServiceVisibilityGate><Layout><PageTransition><TitledRoute title="ポートフォリオ制作の無料相談"><Suspense fallback={<PageFallback />}><ServiceConsultPage /></Suspense></TitledRoute></PageTransition></Layout></ServiceVisibilityGate>
          </Route>
          <Route path="/portfolio-kit/start/en">
            <LegacyPortfolioKitRedirect to="/start/en" />
          </Route>
          <Route path="/start/en">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title="Portfolio Kit Start — English">
                    <Suspense fallback={<PageFallback />}>
                      <ServiceStartPage language="en" />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/start">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title="Portfolio Kit Start">
                    <Suspense fallback={<PageFallback />}>
                      <ServiceStartPage />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/portfolio-kit/start">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title="Portfolio Kit Start">
                    <Suspense fallback={<PageFallback />}>
                      <ServiceStartPage />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/portfolio-kit/guide">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title={PAGE_TITLE.portfolioGuide}>
                    <Suspense fallback={<PageFallback />}>
                      <PortfolioGuidePage />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/portfolio-kit/en">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title="Portfolio Kit — English">
                    <Suspense fallback={<PageFallback />}>
                      <ServicePage language="en" />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/portfolio-kit">
            <ServiceVisibilityGate>
              <Layout>
                <PageTransition>
                  <TitledRoute title="Portfolio Kit">
                    <Suspense fallback={<PageFallback />}>
                      <ServicePage />
                    </Suspense>
                  </TitledRoute>
                </PageTransition>
              </Layout>
            </ServiceVisibilityGate>
          </Route>
          <Route path="/">
            <Layout>
              <PageTransition>
                <TitledRoute>
                  <Suspense fallback={<PageFallback />}>
                    <TopPage />
                  </Suspense>
                </TitledRoute>
              </PageTransition>
            </Layout>
          </Route>
          {/* Catch-all 404 — avoids a blank screen on unknown SPA paths */}
          <Route>
            <Layout>
              <NotFoundPage />
            </Layout>
          </Route>
        </Switch>
        </VolumeGate>
      </ErrorBoundary>
    </Provider>
  );
}

export default App;
