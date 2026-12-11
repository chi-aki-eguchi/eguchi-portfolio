import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useLocation } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { adminApi, jsonOrThrow } from "../../lib/api";
import { leaveVolumePreview, volumePreviewRequested } from "../../lib/volume-preview";
import { isVolumePath } from "../../../shared/volume-path";
import { prefetchVolume } from "./volume-data";

/**
 * 本の部品（pages/volume）。React の lazy と Suspense を使わずに自分で読む：Suspense は届いた中身を出すのを
 * 最大 0.3 秒まとめて待つので、そのあいだ本の中身を頼み始められなかった（2026-12-11 の見直し）。
 */
type VolumeModule = typeof import("../../pages/volume");
let volumeModule: Promise<VolumeModule> | null = null;
let volumeLoaded: VolumeModule | null = null;
function loadVolume(): Promise<VolumeModule> {
  volumeModule ??= import("../../pages/volume").then(
    (mod) => (volumeLoaded = mod),
    (error: unknown) => {
      volumeModule = null;
      throw error;
    },
  );
  return volumeModule;
}

/** 紙の色だけの画面。確かめているあいだに、今までの形が一瞬見えないように。 */
const BLANK: CSSProperties = { position: "fixed", inset: 0, zIndex: 10, background: "#faf9f6" };
const NOTE: CSSProperties = {
  position: "fixed",
  zIndex: 2147483000,
  left: 12,
  bottom: "max(12px, env(safe-area-inset-bottom))",
  maxWidth: "calc(100vw - 24px)",
  display: "flex",
  flexWrap: "wrap",
  gap: "0.3rem 1rem",
  alignItems: "baseline",
  padding: "0.7rem 1rem",
  background: "#faf9f6",
  color: "#2a2a28",
  border: "1px solid rgba(42, 42, 40, 0.25)",
  font: '500 0.75rem/1.6 "Hiragino Mincho ProN", "Yu Mincho", serif',
  letterSpacing: "0.08em",
};
const NOTE_ACTION: CSSProperties = {
  font: "inherit",
  color: "inherit",
  background: "none",
  border: 0,
  padding: 0,
  cursor: "pointer",
  borderBottom: "1px solid currentColor",
};

function leave() {
  leaveVolumePreview();
  window.location.assign(window.location.pathname);
}

function Note({ children }: { children: ReactNode }) {
  return (
    <output style={NOTE} data-volume-note="">
      {children}
      <button type="button" style={NOTE_ACTION} onClick={leave}>
        下書きをやめる
      </button>
    </output>
  );
}

/**
 * 新しい形「一冊の写真集」の下書き（shared/volume.ts）を描くかどうかを決める。
 *
 * `?design=volume` で開いたタブで、管理画面にログインしている人のときだけ、表紙・作品・Film・Info の
 * 住所を新しい形で描く。ほかの人・ほかの住所は今までのまま（children）。
 */
export function VolumeGate({ children }: { children: ReactNode }) {
  const requested = volumePreviewRequested();
  const [location] = useLocation();
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ["admin-me"],
    queryFn: async () => jsonOrThrow<{ authenticated: boolean }>(await adminApi.me.$get()),
    retry: false,
    enabled: requested,
  });
  const candidate = requested && isVolumePath(location);
  const [mod, setMod] = useState<VolumeModule | null>(volumeLoaded);
  const [modFailed, setModFailed] = useState(false);
  // ログインの確かめを待たずに、本の部品と中身（どれも公開の物）を読み始める。
  useEffect(() => {
    if (!candidate || mod) return;
    let alive = true;
    prefetchVolume(queryClient);
    loadVolume().then(
      (loaded) => {
        if (alive) setMod(loaded);
      },
      () => {
        if (alive) setModFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, [candidate, mod, queryClient]);
  if (!requested) return <>{children}</>;
  const admin = location === "/admin" || location.startsWith("/admin/");
  if (me.isPending) return candidate ? <div style={BLANK} /> : <>{children}</>;
  if (!me.data?.authenticated)
    return (
      <>
        {children}
        {!admin && (
          <Note>
            <span>新しい形の下書きは、管理画面にログインしているときだけ見えます。</span>
            <a href="/admin/login" style={NOTE_ACTION}>
              ログインする
            </a>
          </Note>
        )}
      </>
    );
  if (!candidate)
    return (
      <>
        {children}
        {!admin && (
          <Note>
            <span>このページは、まだ今までの形です（下書きに入っていません）。</span>
            <a href="/" style={NOTE_ACTION}>
              下書きの表紙へ
            </a>
          </Note>
        )}
      </>
    );
  if (modFailed && !mod)
    return (
      <>
        {children}
        <Note>
          <span>下書きを読み込めませんでした。</span>
          <a href={window.location.href} style={NOTE_ACTION}>
            もう一度読み込む
          </a>
        </Note>
      </>
    );
  if (!mod) return <div style={BLANK} />;
  const VolumePage = mod.default;
  return <VolumePage path={location}>{children}</VolumePage>;
}
