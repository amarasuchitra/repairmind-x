import { useState } from "react";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { APPS, type AppId } from "./apps.ts";
import { KINDS, chatsIn, type ChatMeta, type ProjectKind, type ProjectMeta } from "./chats.ts";

const D: Record<string, string> = {
  build: "M12 3v2M5.6 5.6l1.4 1.4M3 12h2M18.4 5.6 17 7M21 12h-2M9 18h6M10 21h4M12 7a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9Z",
  repair: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18v3h3l6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z",
  inspect: "M4 6h16M4 12h10M4 18h7M17 15l2 2 3-4",
  chat: "M4 5h16v11H9l-5 4z",
};
export function KindIcon({ id, size = 17 }: { id: ProjectKind | "chat"; size?: number }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={D[id]} /></svg>;
}

/** New chat, projects (for building, repairing or manufacturing checks) and recent chats; the other tools fold away. */
export function Sidebar({ chats, projects, chatId, projectId, app, making, onMaking, onNewChat, onOpenChat, onDeleteChat, onCreate, onDeleteProject, onApp }: {
  chats: ChatMeta[]; projects: ProjectMeta[]; chatId: string; projectId: string | null; app: AppId | null;
  /** the kind of project being named right now */
  making: ProjectKind | null;
  onMaking: (k: ProjectKind | null) => void;
  onNewChat: (project: string | null) => void;
  onOpenChat: (c: ChatMeta) => void;
  onDeleteChat: (id: string) => void;
  onCreate: (kind: ProjectKind, name: string) => void;
  onDeleteProject: (id: string) => void;
  onApp: (id: AppId) => void;
}) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [sure, setSure] = useState<string | null>(null);
  const kindOf = (c: ChatMeta) => projects.find((p) => p.id === c.project)?.kind ?? "chat";
  const row = (c: ChatMeta, icon: boolean) => (
    <div key={c.id} className={`ws-chat${c.id === chatId ? " on" : ""}`}>
      <button onClick={() => onOpenChat(c)} title={c.title} aria-current={c.id === chatId ? "page" : undefined}>
        {icon && <KindIcon id={kindOf(c)} size={14} />}<span>{c.title}</span>
      </button>
      <button className="ws-x" aria-label={`${t("gd.remove")} ${c.title}`} onClick={() => onDeleteChat(c.id)}>×</button>
    </div>
  );
  return (
    <>
      <button className="ws-newchat" onClick={() => onNewChat(null)}><b aria-hidden>＋</b>{t("ws.untitled")}</button>
      <nav className="ws-chats" aria-label={t("ws.menu")}>
        <span className="ws-label">{t("ws.projects")}</span>
        {KINDS.map((k) => {
          const mine = projects.filter((p) => p.kind === k);
          return (
            <div key={k} className="ws-kind">
              <div className="ws-kind-head">
                <KindIcon id={k} /><span>{t(`ws.kind.${k}` as Key)}</span>
                <button className="ws-new" aria-expanded={making === k} aria-label={`${t("ws.newProject")}: ${t(`ws.kind.${k}` as Key)}`} title={t("ws.newProject")}
                  onClick={() => { setName(""); onMaking(making === k ? null : k); }}>＋</button>
              </div>
              {making === k && (
                <form className="ws-make" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onCreate(k, name.trim()); setName(""); } }}>
                  <input autoFocus value={name} maxLength={80} placeholder={t(`ws.make.${k}` as Key)} aria-label={t(`ws.make.${k}` as Key)}
                    onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") onMaking(null); }} />
                  <button className="lab-btn solid" disabled={!name.trim()}>{t("ws.create")}</button>
                </form>
              )}
              {mine.map((p) => {
                const inside = chatsIn(chats, p.id);
                const here = p.id === projectId;
                return (
                  <div key={p.id} className={`ws-project${here ? " on" : ""}`}>
                    <div className="ws-chat">
                      <button title={p.name} aria-expanded={here} onClick={() => (inside[0] ? onOpenChat(inside[0]) : onNewChat(p.id))}><span>{p.name}</span></button>
                      <button className="ws-x" aria-label={`${t("gd.remove")} ${p.name}`} onClick={() => setSure(sure === p.id ? null : p.id)}>×</button>
                    </div>
                    {sure === p.id && (
                      <div className="ws-sure" role="alert">
                        <span>{t("ws.deleteProject", { n: inside.length })}</span>
                        <button className="lab-btn" onClick={() => { setSure(null); onDeleteProject(p.id); }}>{t("gd.remove")}</button>
                        <button className="lab-btn ghost" onClick={() => setSure(null)}>{t("ws.keep")}</button>
                      </div>
                    )}
                    {here && (
                      <div className="ws-inside">
                        {inside.map((c) => row(c, false))}
                        <button className="ws-add" onClick={() => onNewChat(p.id)}>＋ {t("ws.newInProject")}</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
        <span className="ws-label ws-recents">{t("ws.recents")}</span>
        {chats.map((c) => row(c, true))}
        {!chats.length && <p className="ws-none">{t("ws.noChats")}</p>}
        <details className="ws-more">
          <summary>{t("ws.moreTools")}</summary>
          {APPS.map((id) => <button key={id} className={app === id ? "on" : ""} title={t(`ws.app.${id}.d` as Key)} onClick={() => onApp(id)}>{t(`ws.app.${id}` as Key)}</button>)}
        </details>
      </nav>
    </>
  );
}
