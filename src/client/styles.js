    /** Globally injected stylesheet: the settings card, the quick dialog and the inline tool cards. */
    const GLOBAL_STYLE = `/* ===== agy design tokens — Deep Blue Whale (深蓝鲸) · the only place with raw colour values ===== */
:root{
--agy-bg-1:light-dark(#ffffff,#232324);
--agy-bg-2:light-dark(#f5f6f7,#151517);
--agy-bg-3:light-dark(#ebeef2,#2c2c2e);
--agy-bg-muted:light-dark(#f5f6f7,#353638);
--agy-bg-brand:light-dark(#edf3fe,#2c2c2e);
--agy-surface-grad:linear-gradient(180deg,var(--agy-bg-1) 0%,var(--agy-bg-2) 100%);
--agy-overlay:light-dark(rgba(15,17,21,.32),rgba(0,0,0,.64));
--agy-shadow-xs:light-dark(rgba(15,17,21,.06),rgba(0,0,0,.45));
--agy-shadow-tint:light-dark(rgba(15,17,21,.06),rgba(0,0,0,.5));
--agy-shadow-hover:light-dark(rgba(15,17,21,.10),rgba(0,0,0,.6));
--agy-shadow-brand:light-dark(rgba(15,17,21,.18),rgba(0,0,0,.5));
--agy-shadow-pop:light-dark(rgba(15,17,21,.20),rgba(0,0,0,.72));
--agy-text-1:light-dark(#0f1115,#f9fafb);
--agy-text-2:light-dark(#43454a,#cfd3d6);
--agy-text-2-strong:light-dark(#353638,#e1e5ee);
--agy-text-3:light-dark(#61666b,#adb2b8);
--agy-border-1:light-dark(rgba(0,0,0,.14),rgba(255,255,255,.16));
--agy-border-2:light-dark(rgba(0,0,0,.08),rgba(255,255,255,.10));
--agy-border-strong:light-dark(rgba(0,0,0,.22),rgba(255,255,255,.24));
--agy-brand:light-dark(#4868b2,#7aaaff);
--agy-brand-bright:light-dark(#4176e6,#7aaaff);
--agy-brand-fill:light-dark(#0f1115,#f9fafb);
--agy-brand-fill-hover:light-dark(#43454a,#ebeef2);
--agy-on-brand:light-dark(#ffffff,#0f1115);
--agy-brand-soft-bg:light-dark(#ebeef2,#2c2c2e);
--agy-brand-soft-2:light-dark(#f5f6f7,#353638);
--agy-brand-soft-border:light-dark(rgba(0,0,0,.18),rgba(255,255,255,.20));
--agy-brand-halo:light-dark(rgba(72,104,178,.12),rgba(122,170,255,.16));
--agy-success-fg:light-dark(#15803d,#4ed17e);
--agy-success-bg:light-dark(#e6faed,#233c2c);
--agy-success-border:light-dark(#b7dfc7,#2f5a40);
--agy-warning-fg:light-dark(#9a5b00,#f7ad31);
--agy-warning-bg:light-dark(#fef5e7,#27241f);
--agy-warning-border:light-dark(#ecd2a2,#665127);
--agy-danger-fg:light-dark(#c62727,#f25a5a);
--agy-danger-bg:light-dark(#fee2e2,#3a1d1d);
--agy-danger-border:light-dark(#f1b8b8,#6b3535);
--agy-info-fg:var(--agy-brand);
--agy-info-bg:var(--agy-brand-soft-bg);
--agy-info-border:var(--agy-brand-soft-border);
--agy-focus:light-dark(#4176e6,#7aaaff);
--agy-focus-ring:2px solid var(--agy-focus);
--agy-focus-halo:light-dark(rgba(65,118,230,.16),rgba(122,170,255,.22));
--agy-gradient-brand:linear-gradient(135deg,var(--agy-brand-fill) 0%,var(--agy-brand-fill-hover) 100%);
--agy-gradient-soft:linear-gradient(135deg,var(--agy-brand-soft-bg) 0%,var(--agy-bg-1) 100%);
--agy-font-display:"Avenir Next","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
--agy-font-sans:"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif;
--agy-mono:"SF Mono","Menlo","Monaco","Consolas","Liberation Mono",monospace;
--agy-fs-2xs:10px;
--agy-fs-xs:11px;
--agy-fs-sm:12px;
--agy-fs-base:13px;
--agy-fs-md:14px;
--agy-fs-lg:16px;
--agy-fs-xl:20px;
--agy-lh-tight:1.3;
--agy-lh-base:1.6;
--agy-lh-loose:1.65;
--agy-radius-xs:8px;
--agy-radius-sm:8px;
--agy-radius-md:12px;
--agy-radius-lg:18px;
--agy-radius-pill:999px;
--agy-radius-btn:var(--agy-radius-pill);
--agy-radius-input:var(--agy-radius-md);
--agy-radius-card:var(--agy-radius-md);
--agy-radius-panel:var(--agy-radius-lg);
--agy-space-1:4px;
--agy-space-2:8px;
--agy-space-3:12px;
--agy-space-4:16px;
--agy-space-5:20px;
--agy-space-6:24px;
--agy-card-pad:clamp(18px,2.6vw,24px);
--agy-section-gap:clamp(20px,2.4vw,24px);
--agy-label-track:0.12em;
--agy-dur-fast:160ms;
--agy-dur:240ms;
--agy-ease:cubic-bezier(.2,.8,.2,1);
--agy-hero-surface:linear-gradient(135deg,var(--agy-bg-brand) 0%,var(--agy-bg-1) 58%,var(--agy-bg-1) 100%);
--agy-nav-surface:light-dark(rgba(255,255,255,.9),rgba(35,35,36,.92));
--agy-fs-hero:clamp(22px,2.4vw,26px);
--agy-emboss-highlight:light-dark(rgba(255,255,255,.16),rgba(255,255,255,.35));
--agy-emboss-shade:light-dark(rgba(0,0,0,.35),rgba(0,0,0,.18));
--agy-beam:conic-gradient(from var(--agy-beam-angle,0deg),transparent 0deg 55%,var(--agy-brand-bright) 72%,transparent 88% 360deg);
--agy-beam-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);
}

/* ===== base & shared primitives ===== */
.agy-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.agy-icon{display:block;flex:none}
.agy-eyebrow{display:block;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;letter-spacing:var(--agy-label-track);text-transform:uppercase;color:var(--agy-brand)}
.agy-card{display:flex;flex-direction:column;gap:var(--agy-section-gap);padding:var(--agy-card-pad);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-surface-grad);box-shadow:0 1px 2px var(--agy-shadow-xs),0 20px 50px var(--agy-shadow-tint);container-type:inline-size;container-name:agy-settings;font-family:var(--agy-font-sans);font-size:var(--agy-fs-md);line-height:var(--agy-lh-base);color:var(--agy-text-1)}
.agy-head{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-hero{flex-direction:row;align-items:center;gap:var(--agy-space-3)}
.agy-hero-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:46px;height:46px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 10px 22px var(--agy-shadow-brand)}
.agy-hero-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-xl);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.03em;color:var(--agy-text-1)}
.agy-desc{font-size:var(--agy-fs-base);line-height:var(--agy-lh-loose);color:var(--agy-text-2)}
.agy-hint{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-3)}
.agy-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-row-label{flex:0 0 auto;min-width:72px;font-size:var(--agy-fs-base);font-weight:600;color:var(--agy-text-2)}
.agy-field{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:1 1 auto;min-width:0}
.agy-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--agy-space-2)}
.agy-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-note{font-size:var(--agy-fs-base);line-height:var(--agy-lh-base)}
.agy-note-ok{color:var(--agy-success-fg)}
.agy-note-err{color:var(--agy-danger-fg)}
.agy-input,.agy-select{box-sizing:border-box;width:100%;height:34px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-base);transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-textarea{box-sizing:border-box;width:100%;min-height:64px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm);line-height:18px;resize:vertical;transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-input:hover:not(:disabled),.agy-select:hover:not(:disabled),.agy-textarea:hover:not(:disabled){border-color:var(--agy-border-strong)}
.agy-input:focus-visible,.agy-select:focus-visible,.agy-textarea:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-input:disabled,.agy-select:disabled,.agy-textarea:disabled{opacity:.6;cursor:not-allowed}
.agy-check{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;font-size:var(--agy-fs-base);line-height:20px;color:var(--agy-text-1)}
.agy-check input,.agy-tier-enable input,.agy-tier-toggle{margin:0;accent-color:var(--agy-brand-bright);flex:none}

/* buttons: one base + default / primary / ghost / danger × sm / md — all capsules */
.agy-btn,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);box-sizing:border-box;border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-btn);background:var(--agy-bg-1);color:var(--agy-brand);font-family:inherit;font-weight:600;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease),transform var(--agy-dur-fast) var(--agy-ease)}
.agy-btn:hover:not(:disabled),.agy-orch-control:hover:not(:disabled),.agy-orch-copy:hover:not(:disabled){background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-btn:active:not(:disabled),.agy-orch-control:active:not(:disabled),.agy-orch-copy:active:not(:disabled){transform:translateY(1px)}
.agy-btn:disabled,.agy-orch-control:disabled,.agy-tool-abort:disabled,.agy-orch-copy:disabled,.agy-chip:disabled{opacity:.55;cursor:not-allowed}
.agy-btn:focus-visible,.agy-orch-control:focus-visible,.agy-tool-abort:focus-visible,.agy-orch-copy:focus-visible,.agy-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-btn,.agy-btn-md{height:32px;padding:0 var(--agy-space-4);font-size:var(--agy-fs-base)}
.agy-btn-sm,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{height:28px;padding:0 var(--agy-space-3);font-size:var(--agy-fs-sm)}
.agy-btn-ghost,.agy-tool-abort,.agy-orch-copy{background:transparent;border-color:transparent;color:var(--agy-text-2)}
.agy-btn-ghost:hover:not(:disabled),.agy-tool-abort:hover:not(:disabled),.agy-orch-copy:hover:not(:disabled){background:var(--agy-bg-3);border-color:transparent;color:var(--agy-text-1)}
.agy-btn-primary{background-color:var(--agy-brand-fill);background-image:var(--agy-gradient-brand);border-color:transparent;color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-btn-primary:hover:not(:disabled){background-color:var(--agy-brand-fill-hover);border-color:transparent;color:var(--agy-on-brand);box-shadow:0 10px 24px var(--agy-shadow-brand),0 2px 10px var(--agy-shadow-hover);transform:translateY(-1px)}
.agy-btn-primary:active:not(:disabled){transform:translateY(0);box-shadow:0 4px 10px var(--agy-shadow-brand)}
.agy-btn-danger{color:var(--agy-danger-fg);border-color:var(--agy-danger-border);background:var(--agy-bg-1)}
.agy-btn-danger:hover:not(:disabled){background:var(--agy-danger-bg);border-color:var(--agy-danger-fg);color:var(--agy-danger-fg)}

/* chips, segmented options and tags — all capsules */
.agy-chips{display:flex;flex-wrap:wrap;gap:var(--agy-space-2);padding:var(--agy-space-2);max-height:150px;overflow:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-chip{height:28px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-mono);font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-chip:hover:not(:disabled){background:var(--agy-bg-3)}
.agy-chip-on{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:600}

/* overlay, modal and close button */
.agy-overlay{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:var(--agy-space-6);background:var(--agy-overlay);backdrop-filter:blur(4px);animation:agy-fade-in var(--agy-dur) var(--agy-ease) both}
.agy-modal{position:relative;width:min(880px,100%);max-height:86vh;overflow:auto;padding:var(--agy-space-6);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-lg);background:var(--agy-bg-1);box-shadow:0 24px 64px var(--agy-shadow-pop);animation:agy-rise-in var(--agy-dur) var(--agy-ease) both}
.agy-close{position:absolute;top:var(--agy-space-3);inset-inline-end:var(--agy-space-4);display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border:none;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-close:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-close:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}

/* pills (header / hero capsule and orchestration entry) */
.agy-pill,.agy-orch-pill{display:inline-flex;align-items:center;gap:var(--agy-space-1);height:30px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm);font-weight:500;line-height:1;cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px var(--agy-shadow-xs);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-pill{max-width:260px}
.agy-pill:hover,.agy-orch-pill:hover{background:var(--agy-bg-2);border-color:var(--agy-border-strong)}
.agy-pill:focus-visible,.agy-orch-pill:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-pill:disabled{opacity:.6;cursor:default}
.agy-pill-on{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-pill-on:hover{background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border)}
.agy-pill-off{border-color:var(--agy-border-2);background:transparent;color:var(--agy-text-3);box-shadow:none}
.agy-pill-off:hover{background:var(--agy-bg-2)}
.agy-pill-off .agy-pill-tag{color:var(--agy-text-3);font-weight:500}
.agy-pill-tag{font-family:var(--agy-mono);font-weight:700;color:var(--agy-brand)}
.agy-pill-model{overflow:hidden;text-overflow:ellipsis;max-width:130px;font-family:var(--agy-mono);font-size:var(--agy-fs-xs)}
.agy-pill-sub{color:var(--agy-text-3)}
.agy-pill-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--agy-brand-bright)}
.agy-orch-glyph{font-size:var(--agy-fs-sm);color:var(--agy-brand)}

/* quick configuration dialog */
.agy-quick-modal{width:min(680px,100%);display:flex;flex-direction:column;gap:var(--agy-space-4);padding-bottom:0;font-size:var(--agy-fs-base);line-height:var(--agy-lh-base);color:var(--agy-text-1);container-type:inline-size;container-name:agy-quick}
.agy-quick-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);padding-inline-end:36px}
.agy-quick-dialog-head{display:inline-flex;align-items:center;gap:var(--agy-space-3);min-width:0}
.agy-quick-head-icon{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-quick-head-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-quick-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-xl);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.03em;color:var(--agy-text-1)}
.agy-quick-sec{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4) 0 0;border:none;border-top:1px solid var(--agy-border-2);border-radius:0;background:transparent}
.agy-quick-section-title{font-size:var(--agy-fs-sm);font-weight:700;line-height:18px;color:var(--agy-text-1)}
.agy-quick-tier{display:grid;grid-template-columns:112px minmax(0,1fr) 108px;align-items:center;gap:var(--agy-space-3)}
.agy-quick-tier-label{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;min-width:0}
.agy-quick-tier-label .agy-row-label{min-width:0}
.agy-quick-scope-bar{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-quick-scope-row{display:flex;align-items:center;gap:var(--agy-space-3);flex-wrap:wrap}
.agy-quick-scope{display:inline-flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2)}
.agy-scope-option{height:28px;padding:0 var(--agy-space-4);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-scope-option:hover:not(:disabled){color:var(--agy-text-1);background:var(--agy-bg-3)}
.agy-scope-option[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-scope-option:disabled{opacity:.5;cursor:not-allowed}
.agy-scope-option:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-quick-source{color:var(--agy-text-2)}
.agy-quick-scope-hint{display:block}
.agy-quick-presets{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4) 0 0;border:0;border-top:1px solid var(--agy-border-2);border-radius:0;background:transparent}
.agy-quick-scene-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:start;counter-reset:agy-scene}
.agy-scene-card-box{position:relative;display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);counter-increment:agy-scene;transition:border-color var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-scene-card-box:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-scene-card-box[data-active="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 0 0 3px var(--agy-brand-halo)}
.agy-scene-card{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);width:100%;padding:0;border:none;background:transparent;color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-base);font-weight:700;text-align:left;cursor:pointer}
.agy-scene-card-label{display:inline-flex;align-items:baseline;gap:var(--agy-space-2);min-width:0}
.agy-scene-card-label::before{content:counter(agy-scene,decimal-leading-zero);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.08em;color:var(--agy-brand);background:var(--agy-gradient-brand);-webkit-background-clip:text;background-clip:text;-webkit-text-fill-color:transparent}
.agy-scene-card:hover:not(:disabled){color:var(--agy-brand)}
.agy-scene-tagline{display:block;font-size:var(--agy-fs-xs);line-height:16px;font-weight:400;color:var(--agy-text-3)}
.agy-scene-card[aria-pressed="true"]{color:var(--agy-brand)}
.agy-scene-card:disabled{opacity:.55;cursor:not-allowed}
.agy-scene-card:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-scene-card::before{content:"";position:absolute;inset:0;border-radius:var(--agy-radius-md)}
.agy-scene-card-check{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;border-radius:50%;border:1px solid var(--agy-border-1);background:var(--agy-bg-1);color:var(--agy-text-3)}
.agy-scene-card-box[data-active="true"] .agy-scene-card-check{border-color:var(--agy-brand-bright);background:var(--agy-brand-bright);color:var(--agy-on-brand)}
.agy-scene-card-check .agy-icon{opacity:0}
.agy-scene-card-box[data-active="true"] .agy-scene-card-check .agy-icon{opacity:1}
.agy-scene-preview{display:none;flex-direction:column;gap:var(--agy-space-1);margin-top:var(--agy-space-1);padding-top:var(--agy-space-2);border-top:1px solid var(--agy-border-2);font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-scene-card-box[data-active="true"] .agy-scene-preview,.agy-scene-card-box:focus-within .agy-scene-preview{display:flex}
.agy-scene-preview-line,.agy-quick-diff-line{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px}
.agy-scene-preview-none{color:var(--agy-text-3)}
.agy-quick-save-preview{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-muted);font-size:var(--agy-fs-sm);line-height:18px}
.agy-quick-diff-line{color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-quick-dirty{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-sm);font-weight:600;color:var(--agy-warning-fg)}
.agy-quick-dirty::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-warning-fg)}
.agy-quick-confirm{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-quick-confirm-text{font-size:var(--agy-fs-base);font-weight:600;line-height:20px}
.agy-quick-confirm .agy-btn{color:var(--agy-text-1)}
.agy-quick-confirm .agy-btn-danger{color:var(--agy-danger-fg)}
.agy-quick-foot{position:sticky;bottom:0;z-index:2;display:flex;flex-direction:column;gap:var(--agy-space-2);margin:0 calc(var(--agy-space-6) * -1);padding:var(--agy-space-3) var(--agy-space-6) var(--agy-space-5);border-top:1px solid var(--agy-border-2);background:var(--agy-bg-1)}
.agy-quick-foot>.agy-quick-confirm{flex:1 1 100%}
.agy-quick-foot-info{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-quick-foot>.agy-actions{justify-content:flex-end}

/* folds inside the dialog and the settings page */
.agy-quick-fold{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:2px;padding-top:var(--agy-space-3);border-top:1px dashed var(--agy-border-2)}
.agy-quick-fold>summary{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;cursor:pointer;list-style:none;color:var(--agy-text-2);font-size:var(--agy-fs-sm);line-height:18px;user-select:none}
.agy-quick-fold>summary::-webkit-details-marker{display:none}
.agy-quick-fold-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-quick-fold[open] .agy-quick-fold-chev{transform:rotate(90deg)}
.agy-quick-fold-title{font-weight:600;color:var(--agy-text-2)}
.agy-quick-fold>summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-quick-fold-body{display:flex;flex-direction:column;gap:var(--agy-space-3);padding-top:var(--agy-space-1)}
.agy-quick-advanced{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-quick-advanced>.agy-quick-fold-body>.agy-quick-sec{border-top:0;padding-top:0}
.agy-quick-global-defaults .agy-quick-fold-body{padding-top:0}
.agy-quick-repo-policy,.agy-orch-repo-policy{display:flex;flex-direction:column;gap:2px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-quick-repo-policy{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-orch-repo-policy{padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs)}
.agy-quick-repo-policy-text,.agy-orch-repo-policy-text{color:var(--agy-text-2-strong)}
.agy-orch-repo-policy-text{font-size:var(--agy-fs-sm)}
.agy-quick-repo-policy-warn,.agy-orch-repo-policy-warn{color:var(--agy-text-2-strong);overflow-wrap:anywhere}
.agy-orch-repo-policy-warn{font-size:var(--agy-fs-sm)}
.agy-quick-repo-policy[data-status="trusted"] .agy-quick-repo-policy-text,.agy-orch-repo-policy[data-status="trusted"] .agy-orch-repo-policy-text{color:var(--agy-success-fg)}
.agy-quick-repo-policy[data-status="degraded"] .agy-quick-repo-policy-text,.agy-quick-repo-policy[data-status="invalid"] .agy-quick-repo-policy-text,.agy-orch-repo-policy[data-status="degraded"] .agy-orch-repo-policy-text,.agy-orch-repo-policy[data-status="invalid"] .agy-orch-repo-policy-text{color:var(--agy-warning-fg)}

/* ===== settings page: groups, model picker, field feedback, usage, doctor ===== */
.agy-readonly-banner{display:flex;align-items:flex-start;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-base);line-height:20px}
.agy-group{display:flex;flex-direction:column;overflow:hidden;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-group-head{display:flex;align-items:center;gap:var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border-bottom:1px solid var(--agy-border-2);background:var(--agy-gradient-soft)}
.agy-group[data-open="false"] .agy-group-head{border-bottom:none}
.agy-group-toggle{display:flex;align-items:center;gap:var(--agy-space-2);flex:1 1 auto;min-width:0;padding:var(--agy-space-1) 0;border:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-group-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-group-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;width:24px;height:24px;border-radius:var(--agy-radius-xs);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-group-chev .agy-icon,.agy-orch-sec-chev .agy-icon{transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-group-chev .agy-chev-open,.agy-orch-sec-chev .agy-chev-open{transform:rotate(90deg)}
.agy-chev-open{transform:rotate(90deg)}
.agy-group-title{flex:none;font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:24px;font-weight:700;letter-spacing:-.02em;color:var(--agy-text-1)}
.agy-group-hint{flex:1 1 auto;min-width:0;font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-3)}
.agy-group-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex:none;flex-wrap:wrap}
.agy-group-body{display:flex;flex-direction:column;gap:var(--agy-space-3);padding:var(--agy-space-4)}
.agy-group-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:stretch}
.agy-summary-item{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-summary-label{display:inline-flex;align-items:center;gap:var(--agy-space-2);min-width:0;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-summary-label .agy-icon{color:var(--agy-brand)}
.agy-summary-value{font-size:var(--agy-fs-base);line-height:20px;font-weight:600;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-field-status{font-size:var(--agy-fs-sm);line-height:18px;overflow-wrap:anywhere}
.agy-field-status-ok{color:var(--agy-success-fg)}
.agy-field-status-err{color:var(--agy-danger-fg)}
.agy-field-status-saving{color:var(--agy-text-3)}
.agy-field-error{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-danger-fg)}
.agy-field-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-model-picker{position:relative;display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-model-list{display:flex;flex-direction:column;box-sizing:border-box;max-height:168px;overflow:auto;padding:var(--agy-space-1);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);box-shadow:0 8px 24px var(--agy-shadow-tint);font-family:var(--agy-font-sans)}
.agy-model-list-floating{position:absolute;top:calc(100% + var(--agy-space-1));inset-inline-start:0;min-width:100%;z-index:30}
.agy-model-option{display:block;width:100%;box-sizing:border-box;padding:var(--agy-space-1) var(--agy-space-3);border:none;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-1);font-family:var(--agy-mono);font-size:var(--agy-fs-sm);line-height:18px;text-align:left;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-model-option:hover,.agy-model-option[data-active="true"]{background:var(--agy-bg-3)}
.agy-model-option[aria-selected="true"]{color:var(--agy-brand);font-weight:700}
.agy-model-option[aria-selected="true"]::before{content:"✓ "}
.agy-model-empty{padding:var(--agy-space-2) var(--agy-space-3);font-size:var(--agy-fs-sm);color:var(--agy-text-3)}
.agy-metrics{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--agy-space-3)}
.agy-metric-col{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);min-width:0}
.agy-metric-col-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2)}
.agy-metric-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:var(--agy-space-2)}
.agy-metric{display:flex;flex-direction:column;gap:1px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);min-width:0}
.agy-metric[data-over="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg)}
.agy-metric[data-over="true"] .agy-metric-value{color:var(--agy-warning-fg)}
.agy-metric-label{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-metric-value{font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:22px;font-weight:700;font-variant-numeric:tabular-nums;letter-spacing:-.02em;color:var(--agy-brand)}
.agy-metric-warn{font-size:var(--agy-fs-sm);color:var(--agy-warning-fg)}
.agy-usage{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-doctor{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-doctor-toolbar{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-doctor-group{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1)}
.agy-doctor-group-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);margin-bottom:var(--agy-space-1)}
.agy-doctor-item{display:flex;align-items:flex-start;gap:var(--agy-space-2);font-size:var(--agy-fs-base);line-height:20px}
.agy-doctor-glyph{flex:none;width:14px;text-align:center;font-weight:700}
.agy-doctor-item[data-status="ok"] .agy-doctor-glyph{color:var(--agy-success-fg)}
.agy-doctor-item[data-status="warn"] .agy-doctor-glyph{color:var(--agy-warning-fg)}
.agy-doctor-item[data-status="fail"] .agy-doctor-glyph{color:var(--agy-danger-fg)}
.agy-doctor-item-body{display:flex;flex-direction:column;gap:1px;flex:1 1 auto;min-width:0}
.agy-doctor-item-label{color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-doctor-item-detail{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-doctor-advice{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-warning-fg);overflow-wrap:anywhere}
.agy-doctor-summary{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-sm);color:var(--agy-text-2)}

/* ===== tool cards ===== */
.agy-tool{display:flex;flex-direction:column;gap:var(--agy-space-2);margin:2px 0;font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:18px;color:var(--agy-text-1)}
.agy-tool-head{display:flex;align-items:center;gap:var(--agy-space-2);width:100%;box-sizing:border-box;padding:10px var(--agy-space-3);border:1px solid var(--agy-border-2);border-inline-start:3px solid var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);color:inherit;font:inherit;text-align:left;cursor:pointer;box-shadow:0 1px 2px var(--agy-shadow-xs);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-head:hover:not(.agy-tool-head-static){background:var(--agy-bg-2);box-shadow:0 2px 10px var(--agy-shadow-tint)}
.agy-tool-head:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-tool-head-static{cursor:default}
.agy-tool-head-stack{flex-wrap:wrap}
.agy-tool-head-stack .agy-tool-meta{flex-basis:auto}
.agy-tool-head[data-tone="success"]{border-inline-start-color:var(--agy-success-fg);background:color-mix(in srgb,var(--agy-success-bg) 46%,var(--agy-bg-1))}
.agy-tool-head[data-tone="warning"]{border-inline-start-color:var(--agy-warning-fg);background:color-mix(in srgb,var(--agy-warning-bg) 42%,var(--agy-bg-1))}
.agy-tool-head[data-tone="danger"]{border-inline-start-color:var(--agy-danger-fg);background:color-mix(in srgb,var(--agy-danger-bg) 46%,var(--agy-bg-1))}
.agy-tool-head[data-tone="brand"]{border-inline-start-color:var(--agy-brand-bright);background:var(--agy-bg-1)}
.agy-tool-badge{display:inline-flex;align-items:center;padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;text-transform:uppercase;letter-spacing:.08em;flex:none;background:var(--agy-bg-2);border:1px solid var(--agy-border-2);color:var(--agy-text-2)}
.agy-tool-badge-plan,.agy-tool-badge-review{color:var(--agy-info-fg);border-color:var(--agy-info-border);background:var(--agy-info-bg)}
.agy-tool-badge-quick{color:var(--agy-text-2)}
.agy-tool-verdict{display:inline-flex;align-items:center;padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.02em;flex:none}
.agy-tool-verdict-pass,.agy-orch-verdict[data-verdict="pass"]{color:var(--agy-success-fg);background:var(--agy-success-bg)}
.agy-tool-verdict-notes,.agy-tool-verdict-stale,.agy-orch-verdict[data-verdict="notes"],.agy-orch-verdict[data-verdict="stale"],.agy-orch-verdict[data-verdict="partial"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-tool-verdict-fail,.agy-orch-verdict[data-verdict="fail"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-title{font-family:var(--agy-mono);font-weight:700;flex:none;font-size:var(--agy-fs-sm)}
.agy-tool-meta{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--agy-text-2);font-size:var(--agy-fs-sm)}
.agy-tool-summary{font-variant-numeric:tabular-nums}
.agy-tool-timer{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);font-variant-numeric:tabular-nums;color:var(--agy-text-3)}
.agy-tool-abort{flex:none;margin-left:auto}
.agy-tool-abort:hover:enabled{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-live-dot{width:7px;height:7px;border-radius:50%;flex:none;background:var(--agy-success-fg);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-tool-activity{padding:0 var(--agy-space-2) 2px;font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2);word-break:break-word}
.agy-tool-activity-cap{display:-webkit-box;overflow:hidden;max-height:32px;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
.agy-tool-body{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-tool-sec{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);margin-bottom:var(--agy-space-1)}
.agy-tool-pre{margin:0;padding:var(--agy-space-2) var(--agy-space-3);max-height:260px;overflow:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-sm);line-height:18px;white-space:pre-wrap;word-break:break-word}
.agy-md-doc>.agy-tool-pre:not(.agy-md-source){white-space:normal;font-family:var(--agy-font-sans)}

/* Markdown preview + source toggle for plan and tool card answers */
.agy-md-doc{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-md-toolbar{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-md-label{min-width:0;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-md-modes{display:inline-flex;align-items:center;gap:2px;margin-inline-start:auto;padding:2px;border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);max-width:100%}
.agy-md-mode{padding:1px var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-md-mode:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-md-mode[aria-pressed="true"]{background:var(--agy-brand-soft-bg);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-md-mode:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-md-body{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);line-height:19px;color:var(--agy-text-1);white-space:normal;word-break:normal;overflow-wrap:anywhere}
.agy-md-body>*{min-width:0}
.agy-md-p{margin:0}
.agy-md-h{margin:0;font-family:var(--agy-font-display);font-weight:700;line-height:1.35;color:var(--agy-text-1)}
.agy-md-h1{font-size:var(--agy-fs-lg)}
.agy-md-h2{font-size:var(--agy-fs-md)}
.agy-md-h3{font-size:var(--agy-fs-base)}
.agy-md-h4,.agy-md-h5,.agy-md-h6{font-size:var(--agy-fs-sm)}
.agy-md-list{display:flex;flex-direction:column;gap:2px;margin:0;padding-inline-start:20px}
.agy-md-li{min-width:0}
.agy-md-li>p{margin:0}
.agy-md-li-task{list-style:none;margin-inline-start:-18px}
.agy-md-li>ul,.agy-md-li>ol{margin-top:2px}
.agy-md-quote{display:flex;flex-direction:column;gap:var(--agy-space-1);margin:0;padding:var(--agy-space-1) var(--agy-space-3);border-inline-start:3px solid var(--agy-border-strong);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);color:var(--agy-text-2)}
.agy-md-hr{margin:var(--agy-space-1) 0;border:0;border-top:1px solid var(--agy-border-2)}
.agy-md-code{display:flex;flex-direction:column;gap:2px;min-width:0;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);overflow:hidden}
.agy-md-code-lang{padding:2px var(--agy-space-2);border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);line-height:16px;letter-spacing:.04em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-md-pre{margin:0;padding:var(--agy-space-2) var(--agy-space-3);overflow:auto;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:17px;white-space:pre;color:var(--agy-text-1);tab-size:2}
.agy-md-codeblock{font:inherit}
.agy-md-code-inline{padding:1px var(--agy-space-1);border-radius:var(--agy-radius-xs);background:var(--agy-bg-3);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-md-strong{font-weight:700;color:var(--agy-text-1)}
.agy-md-em{font-style:italic}
.agy-md-del{text-decoration:line-through;color:var(--agy-text-3)}
.agy-md-link{color:var(--agy-brand);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px;overflow-wrap:anywhere}
.agy-md-link:hover{color:var(--agy-brand-bright)}
.agy-md-file-link{padding:0;border:none;background:transparent;font:inherit;cursor:pointer;text-align:left}
.agy-md-link-plain{color:var(--agy-text-2);text-decoration:none}
.agy-md-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px;border-radius:var(--agy-radius-xs)}
.agy-md-table-wrap{max-width:100%;overflow-x:auto;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1)}
.agy-md-table{width:100%;border-collapse:collapse;font-size:var(--agy-fs-xs);line-height:17px}
.agy-md-table th,.agy-md-table td{padding:var(--agy-space-1) var(--agy-space-2);border-bottom:1px solid var(--agy-border-2);border-inline-end:1px solid var(--agy-border-2);text-align:left;vertical-align:top;overflow-wrap:anywhere}
.agy-md-table th{background:var(--agy-bg-2);font-weight:700;color:var(--agy-text-1);white-space:nowrap}
.agy-md-table tr:last-child td{border-bottom:0}
.agy-md-table th:last-child,.agy-md-table td:last-child{border-inline-end:0}
.agy-tool-findings{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-tool-finding{display:flex;flex-direction:column;gap:2px;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-sm)}
.agy-tool-finding-head{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-tool-sev{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.agy-tool-sev-blocker,.agy-tool-sev-major,.agy-orch-sev[data-sev="blocker"],.agy-orch-sev[data-sev="major"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-tool-sev-minor,.agy-tool-sev-nit,.agy-orch-sev[data-sev="minor"],.agy-orch-sev[data-sev="nit"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-tool-fix{color:var(--agy-text-2);padding-inline-start:var(--agy-space-2)}
.agy-tool-chev{display:inline-flex;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-error{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-3);border:1px solid var(--agy-danger-border);border-radius:var(--agy-radius-sm);background:var(--agy-danger-bg);color:var(--agy-danger-fg);font-size:var(--agy-fs-sm);line-height:17px}
.agy-tool-error-hint{font-weight:700}
.agy-tool-error-advice{line-height:17px}
.agy-tool-raw-toggle{cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-2);padding:2px 0;overflow-wrap:anywhere}
.agy-tool-raw-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-tool-raw[open] .agy-tool-raw-toggle{margin-bottom:var(--agy-space-1)}

/* shared status view, skeletons and animations */
.agy-status{justify-content:flex-start}
.agy-status-view{display:flex;align-items:flex-start;gap:var(--agy-space-3);box-sizing:border-box;padding:var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-status-icon{flex:none;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:var(--agy-radius-md);background:var(--agy-brand-soft-bg);color:var(--agy-brand);font-size:var(--agy-fs-base);font-weight:700;line-height:1}
.agy-status[data-tone="danger"] .agy-status-icon{background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-status[data-tone="warn"] .agy-status-icon{background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-status[data-tone="brand"] .agy-status-icon{background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-status-copy{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:1 1 auto;min-width:0}
.agy-status-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:20px;letter-spacing:-.01em;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-status-desc{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-2);overflow-wrap:anywhere}
.agy-status-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;margin-top:var(--agy-space-1)}
.agy-status-count{font-size:var(--agy-fs-sm);color:var(--agy-text-2);font-variant-numeric:tabular-nums}
.agy-skeleton{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-2)}
.agy-skeleton-bar{display:block;height:10px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-skeleton-bar[data-span="2"]{width:82%}
.agy-skeleton-bar[data-span="3"]{width:56%}
@keyframes agy-pulse{0%,100%{opacity:1}50%{opacity:.35}}
@keyframes agy-fade-in{from{opacity:0}to{opacity:1}}
@keyframes agy-rise-in{from{opacity:0;transform:translateY(6px) scale(.992)}to{opacity:1;transform:none}}

/* ===== orchestration panel ===== */
/* The panel owns its scrollport: the host pane clips overflow, and top:0 must
   stick the margin box (zero top padding, zero top margin on the sticky block). */
.agy-orch{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;gap:var(--agy-space-4);padding:0 16px 24px;background:var(--agy-bg-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:var(--agy-lh-base);color:var(--agy-text-1);container-type:inline-size;container-name:agy-orch}
.agy-orch>*{flex:none}
.agy-orch-status{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;height:100%;box-sizing:border-box;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:var(--agy-space-5) var(--agy-space-4);background:var(--agy-bg-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-base);line-height:18px;color:var(--agy-text-2)}
.agy-orch-head{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-lg);line-height:var(--agy-lh-tight);font-weight:700;letter-spacing:-.02em;color:var(--agy-text-1)}
.agy-orch-mode{padding:2px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-brand);background:var(--agy-brand-soft-bg);border:1px solid var(--agy-brand-soft-border)}
.agy-orch-inactive-note{margin:0;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);color:var(--agy-text-3);font-size:var(--agy-fs-sm);line-height:18px}
.agy-orch-live{width:8px;height:8px;border-radius:50%;flex:none;background:var(--agy-border-1)}
.agy-orch-live[data-live="true"]{background:var(--agy-success-fg);box-shadow:0 0 0 3px color-mix(in srgb,var(--agy-success-fg) 22%,transparent);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-meta{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-orch-derived{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);border:1px dashed var(--agy-border-1);border-radius:var(--agy-radius-pill);padding:1px var(--agy-space-2)}
.agy-orch-sec{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0}
.agy-orch-panel-sec{padding:var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-1);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-sec-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px}
.agy-orch-sec-toggle{display:flex;align-items:center;gap:var(--agy-space-2);flex:1 1 auto;flex-wrap:wrap;row-gap:2px;min-width:0;padding:2px 0;border:none;background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-sec-toggle:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-sec-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;width:22px;height:22px;border-radius:var(--agy-radius-xs);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-sec-title{font-size:var(--agy-fs-base);font-weight:700;letter-spacing:.01em;color:var(--agy-text-1)}
.agy-orch-sec-hint{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-sec-count{flex:none;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);background:var(--agy-brand-soft-bg);color:var(--agy-brand);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;font-variant-numeric:tabular-nums}
.agy-orch-sec-body{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-sub{font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);color:var(--agy-text-3)}
.agy-orch-seats{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-seat{display:flex;align-items:center;gap:var(--agy-space-2);width:100%;box-sizing:border-box;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2);color:inherit;font:inherit;font-size:var(--agy-fs-sm);text-align:left;cursor:pointer;flex-wrap:wrap;row-gap:2px;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-seat:hover{background:var(--agy-bg-1);border-color:var(--agy-brand-soft-border);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-seat:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-seat[data-enabled="false"]{opacity:.55}
.agy-orch-seat[data-enabled="false"] .agy-orch-seat-model{text-decoration:line-through}
.agy-orch-seat[data-live="true"]{border-color:var(--agy-success-border);background:var(--agy-success-bg)}
.agy-orch-seat-label{flex:0 0 auto;min-width:0;max-width:100%;width:34px;font-weight:700;color:var(--agy-text-2)}
.agy-orch-seat-model{flex:1 1 8em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);overflow-wrap:anywhere}
.agy-orch-effort{flex:0 0 auto;max-width:100%;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);border:1px solid var(--agy-border-1);color:var(--agy-text-2);overflow-wrap:anywhere;background:var(--agy-bg-1)}
.agy-orch-src{flex:0 0 auto;max-width:100%;font-size:var(--agy-fs-2xs);color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-orch-src[data-src="session"]{color:var(--agy-brand);font-weight:600}
.agy-orch-gate{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-inline-start:3px solid var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-orch-gate[data-state="fail"]{border-color:var(--agy-danger-border);border-inline-start-color:var(--agy-danger-fg);background:color-mix(in srgb,var(--agy-danger-bg) 55%,var(--agy-bg-1))}
.agy-orch-gate[data-state="stale"],.agy-orch-gate[data-state="dirty"],.agy-orch-gate[data-state="stalled"]{border-color:var(--agy-warning-border);border-inline-start-color:var(--agy-warning-fg);background:color-mix(in srgb,var(--agy-warning-bg) 48%,var(--agy-bg-1))}
.agy-orch-gate[data-state="reviewing"]{border-color:var(--agy-info-border);border-inline-start-color:var(--agy-info-fg);background:color-mix(in srgb,var(--agy-info-bg) 60%,var(--agy-bg-1))}
.agy-orch-gate[data-state="accepted"],.agy-orch-gate[data-state="clean"]{border-color:var(--agy-success-border);border-inline-start-color:var(--agy-success-fg);background:color-mix(in srgb,var(--agy-success-bg) 50%,var(--agy-bg-1))}
.agy-orch-gate-head{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-gate-state{font-weight:700;font-size:var(--agy-fs-base)}
.agy-orch-gate[data-state="clean"] .agy-orch-gate-state,.agy-orch-gate[data-state="accepted"] .agy-orch-gate-state{color:var(--agy-success-fg)}
.agy-orch-gate[data-state="fail"] .agy-orch-gate-state{color:var(--agy-danger-fg)}
.agy-orch-gate[data-state="stale"] .agy-orch-gate-state,.agy-orch-gate[data-state="dirty"] .agy-orch-gate-state,.agy-orch-gate[data-state="stalled"] .agy-orch-gate-state{color:var(--agy-warning-fg)}
.agy-orch-gate[data-state="reviewing"] .agy-orch-gate-state{color:var(--agy-info-fg)}
.agy-orch-activity{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-md);background:var(--agy-bg-brand);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-activity-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-brand-bright);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-activity-label{flex:none;color:var(--agy-text-2);font-weight:600}
.agy-orch-activity-text{flex:1 1 auto;min-width:0;word-break:break-word;color:var(--agy-text-1)}
.agy-orch-controls{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-control-danger{color:var(--agy-danger-fg);border-color:var(--agy-danger-border);background:transparent}
.agy-orch-control-danger:hover:not(:disabled){background:var(--agy-danger-bg);border-color:var(--agy-danger-fg);color:var(--agy-danger-fg)}
.agy-orch-reason{height:28px;flex:1 1 120px;min-width:0;max-width:100%;box-sizing:border-box;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-input);background:var(--agy-bg-1);color:var(--agy-text-1);font:inherit;font-size:var(--agy-fs-sm)}
.agy-orch-control-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg)}
.agy-orch-repo-policy[data-status="trusted"] .agy-orch-repo-policy-text{color:var(--agy-success-fg)}
.agy-orch-repo-policy[data-status="degraded"] .agy-orch-repo-policy-text,.agy-orch-repo-policy[data-status="invalid"] .agy-orch-repo-policy-text{color:var(--agy-warning-fg)}
.agy-orch-fact{font-size:var(--agy-fs-xs);padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-1);color:var(--agy-text-2);background:var(--agy-bg-1);max-width:100%;overflow-wrap:anywhere}
.agy-orch-finding{display:flex;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-sm);line-height:17px}
.agy-orch-sev{flex:none;align-self:flex-start;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.agy-orch-finding-text{flex:1 1 auto;min-width:0;word-break:break-word}
.agy-orch-copy{flex:none;align-self:flex-start;color:var(--agy-text-3)}
.agy-orch-finding-loc{font-family:var(--agy-mono);color:var(--agy-text-3)}
.agy-orch-findings{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-review{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-review-head{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-verdict{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);font-weight:700}
.agy-orch-review-summary{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-2)}
.agy-orch-trail{display:flex;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-trail-chip{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-1);background:var(--agy-bg-1);color:inherit;font:inherit;font-size:var(--agy-fs-xs);cursor:pointer}
.agy-orch-trail-chip[data-active="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg)}
.agy-orch-trail-chip[data-verdict="fail"]{border-color:var(--agy-danger-border)}
.agy-orch-trail-chip[data-verdict="stale"],.agy-orch-trail-chip[data-verdict="partial"]{border-color:var(--agy-warning-border)}
.agy-orch-plan{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-plan-trail{display:flex;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-evolution{flex:none;align-self:flex-start;padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);border:1px solid var(--agy-border-1);color:var(--agy-text-2)}
.agy-orch-evolution[data-evolution="new"]{color:var(--agy-brand);border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg)}
.agy-orch-plan-meta{font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-plan-text{margin:0;padding:var(--agy-space-3);max-height:180px;overflow:auto;border-radius:var(--agy-radius-md);background:var(--agy-bg-2);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm);line-height:19px;word-break:break-word;min-width:0}
.agy-orch-plan-text.agy-md-source{font-family:var(--agy-mono);line-height:18px;white-space:pre-wrap}
.agy-orch-plan[data-open="true"] .agy-orch-plan-text{max-height:60vh}
.agy-orch-link{align-self:flex-start;padding:0;border:none;background:transparent;color:var(--agy-brand);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-link:hover{color:var(--agy-brand-bright)}
.agy-orch-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-calls{display:flex;flex-direction:column}
.agy-orch-call{display:flex;flex-direction:column;min-width:0}
.agy-orch-call+.agy-orch-call{border-top:1px solid var(--agy-border-2)}
.agy-orch-call-head{display:flex;align-items:center;flex-wrap:nowrap;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-call-head[role="button"]{cursor:pointer}
.agy-orch-call-head[role="button"]:hover,.agy-orch-call[data-open="true"]>.agy-orch-call-head{background:var(--agy-bg-2)}
.agy-orch-call-index{flex:none;min-width:18px;text-align:right;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-tier{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);font-weight:700;font-size:var(--agy-fs-2xs);line-height:1;letter-spacing:.02em;text-transform:uppercase;color:var(--agy-text-2)}
.agy-orch-call-tier[data-tier="plan"],.agy-orch-call-tier[data-tier="review"]{color:var(--agy-info-fg)}
.agy-orch-call .agy-orch-fact{flex:none}
.agy-orch-call-model{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-orch-call-metrics{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-metric[data-hit="true"]{color:var(--agy-success-fg);font-weight:600}
.agy-orch-call-head:focus-visible{outline:var(--agy-focus-ring);outline-offset:-1px}
.agy-orch-call-ms{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-call-state{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-call-state[data-state="error"]{color:var(--agy-danger-fg)}
.agy-orch-call-state[data-state="done"]{color:var(--agy-success-fg)}
.agy-orch-call-state[data-state="running"]{color:var(--agy-brand)}
.agy-orch-call-state[data-state="canceled"]{color:var(--agy-text-3)}
.agy-orch-call[data-state="running"] .agy-orch-call-model,.agy-orch-call[data-state="running"] .agy-orch-call-ms{color:var(--agy-brand)}
.agy-orch-call[data-state="error"] .agy-orch-call-model{color:var(--agy-danger-fg)}
.agy-orch-call-detail{display:flex;flex-direction:column;gap:var(--agy-space-1);margin:0 var(--agy-space-2) var(--agy-space-2);padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:17px;color:var(--agy-text-2);word-break:break-word}
.agy-orch-call-error{margin:0;padding:0;max-height:180px;overflow:auto;border:0;background:transparent;color:var(--agy-danger-fg);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px;white-space:pre-wrap;word-break:break-word}
.agy-orch-budget{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-todos{display:flex;flex-direction:column;gap:2px}
.agy-orch-todo{display:flex;align-items:flex-start;gap:var(--agy-space-2);padding:2px var(--agy-space-1);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);line-height:16px}
.agy-orch-todo-glyph{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);color:var(--agy-text-3)}
.agy-orch-todo[data-state="in_progress"] .agy-orch-todo-glyph{color:var(--agy-brand)}
.agy-orch-todo[data-state="completed"] .agy-orch-todo-glyph{color:var(--agy-success-fg)}
.agy-orch-todo[data-state="completed"] .agy-orch-todo-text{color:var(--agy-text-3);text-decoration:line-through}
.agy-orch-todo-text{flex:1 1 auto;min-width:0;word-break:break-word}
.agy-orch-steps{display:flex;flex-direction:column}
.agy-orch-step-item{min-width:0}
.agy-orch-step-item+.agy-orch-step-item{border-top:1px solid var(--agy-border-2)}
.agy-orch-step{display:flex;align-items:center;flex-wrap:nowrap;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-step:hover,.agy-orch-step-item[data-open="true"]>.agy-orch-step{background:var(--agy-bg-2)}
.agy-orch-step:focus-visible{outline:var(--agy-focus-ring);outline-offset:-1px}
.agy-orch-step-index{flex:none;min-width:18px;text-align:right;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-step-role{flex:none;display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);color:var(--agy-text-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;letter-spacing:.02em}
.agy-orch-step-tool{flex:none;max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-weight:700;font-size:var(--agy-fs-xs);color:var(--agy-text-1)}
.agy-orch-step-brief{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--agy-text-2);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-step-detail-inline{color:var(--agy-danger-fg)}
.agy-orch-step-ms{flex:none;font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-variant-numeric:tabular-nums;line-height:16px;color:var(--agy-text-3)}
.agy-orch-step-state{flex:none;width:12px;text-align:center;font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-step-state[data-state="done"]{color:var(--agy-success-fg)}
.agy-orch-step-state[data-state="error"]{color:var(--agy-danger-fg)}
.agy-orch-step-state[data-state="running"]{color:var(--agy-brand)}
.agy-orch-step-state[data-state="canceled"]{color:var(--agy-text-3)}
.agy-orch-step[data-state="ACTIVE"] .agy-orch-step-tool,.agy-orch-step[data-state="ACTIVE"] .agy-orch-step-ms{color:var(--agy-brand)}
.agy-orch-step[data-state="ERROR"] .agy-orch-step-tool{color:var(--agy-danger-fg)}
.agy-orch-step[data-state="CANCELED"] .agy-orch-step-tool,.agy-orch-step[data-state="CANCELED"] .agy-orch-step-brief,.agy-orch-step[data-state="CANCELED"] .agy-orch-step-ms{color:var(--agy-text-3)}
.agy-orch-step-detail{margin:0 var(--agy-space-2) var(--agy-space-2);padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:17px;color:var(--agy-text-2);word-break:break-word}
.agy-orch-step-detail-tool{font-family:var(--agy-mono);font-weight:700;line-height:16px;color:var(--agy-text-1)}
.agy-orch-step-detail-brief{white-space:pre-wrap}
.agy-orch-step-detail-error{color:var(--agy-danger-fg);white-space:pre-wrap}
.agy-orch-step-detail-tool+.agy-orch-step-detail-brief,.agy-orch-step-detail-tool+.agy-orch-step-detail-error,.agy-orch-step-detail-brief+.agy-orch-step-detail-error{margin-top:var(--agy-space-1)}
.agy-orch-empty{display:flex;flex-direction:column;gap:var(--agy-space-3);align-items:flex-start;padding:var(--agy-space-4);border:1px dashed var(--agy-border-1);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);font-size:var(--agy-fs-sm);color:var(--agy-text-2)}
.agy-orch-empty-icon{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border:none;border-radius:var(--agy-radius-md);background:var(--agy-gradient-brand);color:var(--agy-on-brand);box-shadow:0 8px 18px var(--agy-shadow-brand)}
.agy-orch-empty-copy{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-orch-empty-title{font-size:var(--agy-fs-base);font-weight:700;line-height:20px;color:var(--agy-text-1)}
.agy-orch-empty-compact{gap:var(--agy-space-1);border-style:solid}
.agy-orch-foot{display:flex;flex-direction:column;gap:2px;padding-top:var(--agy-space-3);border-top:1px solid var(--agy-border-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-foot-meta{font-family:var(--agy-mono);letter-spacing:.04em}
.agy-orch-settings{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);flex-wrap:wrap;margin-top:var(--agy-space-3);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-bg-2)}
.agy-orch-settings-text{display:flex;flex-direction:column;gap:2px;min-width:0}

/* v1.2.1 panel sections: sticky top, summary, gate details, findings, timeline */
.agy-orch-top{position:sticky;top:0;z-index:3;display:flex;flex-direction:column;gap:var(--agy-space-2);margin:0 -16px;padding:14px 16px 0;border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2)}
.agy-orch-summary{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-summary-row{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-sm);color:var(--agy-text-2)}
.agy-orch-summary-run{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-weight:700;color:var(--agy-text-2);min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-run[data-live="true"]{color:var(--agy-success-fg)}
.agy-orch-summary-gate{padding:1px var(--agy-space-2);border-radius:var(--agy-radius-pill);font-weight:600;min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-gate[data-state="reviewing"]{color:var(--agy-info-fg);background:var(--agy-info-bg)}
.agy-orch-summary-gate[data-state="fail"]{color:var(--agy-danger-fg);background:var(--agy-danger-bg)}
.agy-orch-summary-gate[data-state="dirty"],.agy-orch-summary-gate[data-state="stalled"],.agy-orch-summary-gate[data-state="stale"]{color:var(--agy-warning-fg);background:var(--agy-warning-bg)}
.agy-orch-summary-gate[data-state="clean"],.agy-orch-summary-gate[data-state="accepted"]{color:var(--agy-success-fg);background:var(--agy-success-bg)}
.agy-orch-summary-usage{color:var(--agy-text-3);font-variant-numeric:tabular-nums;min-width:0;max-width:100%;overflow-wrap:anywhere}
.agy-orch-summary-cost{margin:0;font-size:var(--agy-fs-sm)}
.agy-orch-showall{align-self:flex-start;padding:2px var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-showall:hover{background:var(--agy-bg-3);border-color:var(--agy-border-strong)}
.agy-orch-showall:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-gate-next{display:flex;flex-direction:column;gap:2px;padding:var(--agy-space-2) var(--agy-space-3);border-radius:var(--agy-radius-sm);background:var(--agy-bg-1);border:1px solid var(--agy-border-2)}
.agy-orch-gate-next-title{font-size:var(--agy-fs-base);font-weight:700;color:var(--agy-text-1)}
.agy-orch-gate-next-advice{font-size:var(--agy-fs-sm);line-height:18px;color:var(--agy-text-2)}
.agy-orch-gate[data-state="fail"] .agy-orch-gate-next-title{color:var(--agy-danger-fg)}
.agy-orch-gate[data-state="stalled"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="dirty"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="stale"] .agy-orch-gate-next-title{color:var(--agy-warning-fg)}
.agy-orch-gate[data-state="clean"] .agy-orch-gate-next-title,.agy-orch-gate[data-state="accepted"] .agy-orch-gate-next-title{color:var(--agy-success-fg)}
.agy-orch-gate[data-state="reviewing"] .agy-orch-gate-next-title{color:var(--agy-info-fg)}
.agy-orch-gate-dirs-toggle{align-self:flex-start;display:inline-flex;align-items:center;gap:var(--agy-space-1)}
.agy-orch-gate-dirs{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-gate-viewrow{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;min-width:0}
.agy-orch-gate-viewrow .agy-orch-gate-dirs-toggle{align-self:center}
.agy-orch-gate-viewtabs{display:inline-flex;align-items:center;flex-wrap:wrap;gap:2px;max-width:100%;padding:2px;border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2)}
.agy-orch-gate-viewtab{padding:2px var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-gate-viewtab:hover:not(:disabled){background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-orch-gate-viewtab[aria-pressed="true"]{background:var(--agy-brand-soft-bg);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-orch-gate-viewtab:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-gate-viewtab:disabled{opacity:.55;cursor:not-allowed}
.agy-orch-gate-dir-list,.agy-orch-gate-file-list{display:flex;flex-direction:column;gap:2px;margin-top:var(--agy-space-1);min-width:0}
.agy-orch-gate-dir{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px;min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm)}
.agy-orch-gate-file{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;row-gap:2px;min-width:0;padding:var(--agy-space-1) var(--agy-space-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);border:1px solid var(--agy-border-2);font-size:var(--agy-fs-sm)}
.agy-orch-gate-dir-state{flex:none;font-weight:700;color:var(--agy-text-2)}
.agy-orch-gate-dir[data-state="fail"] .agy-orch-gate-dir-state{color:var(--agy-danger-fg)}
.agy-orch-gate-dir[data-state="dirty"] .agy-orch-gate-dir-state,.agy-orch-gate-dir[data-state="stale"] .agy-orch-gate-dir-state{color:var(--agy-warning-fg)}
.agy-orch-gate-dir[data-state="clean"] .agy-orch-gate-dir-state{color:var(--agy-success-fg)}
.agy-orch-gate-dir-path,.agy-orch-gate-file-path{flex:1 1 8em;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-3);overflow-wrap:anywhere;text-align:left}
.agy-orch-gate-file-open{align-self:auto;font-weight:600;color:var(--agy-brand);cursor:pointer}
.agy-orch-gate-file-open:hover{color:var(--agy-brand-bright);text-decoration:underline}
.agy-orch-gate-file[data-fileless="true"] .agy-orch-gate-file-path{font-family:inherit;color:var(--agy-text-2)}
.agy-orch-gate-dir-meta,.agy-orch-gate-file-meta{flex:0 1 auto;min-width:0;font-size:var(--agy-fs-2xs);color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-orch-accept-confirm{display:inline-flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-filters{display:flex;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap}
.agy-orch-filter-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-xs);line-height:18px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-filter-chip:hover{background:var(--agy-bg-3)}
.agy-orch-filter-chip[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:600}
.agy-orch-filter-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-finding-group{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-orch-finding-group-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-finding-main{display:flex;flex-direction:column;gap:2px;flex:1 1 auto;min-width:0}
.agy-orch-finding-text-clamped{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-finding-toggle{align-self:flex-start;font-size:var(--agy-fs-xs)}
.agy-orch-finding-loc-link{padding:0;border:none;background:transparent;font:inherit;cursor:pointer;text-decoration:underline;text-decoration-style:dotted}
.agy-orch-finding-loc-link:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-timeline{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-timeline-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-xs);line-height:16px;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-timeline-chip:hover{background:var(--agy-bg-3)}
.agy-orch-timeline-chip[data-active="true"]{border-color:var(--agy-brand-soft-border);color:var(--agy-brand);background:var(--agy-brand-soft-bg)}
.agy-orch-timeline-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-orch-timeline-dot{width:6px;height:6px;border-radius:50%;flex:none;background:var(--agy-text-3)}
.agy-orch-timeline-chip[data-verdict="pass"] .agy-orch-timeline-dot{background:var(--agy-success-fg)}
.agy-orch-timeline-chip[data-verdict="notes"] .agy-orch-timeline-dot,.agy-orch-timeline-chip[data-verdict="stale"] .agy-orch-timeline-dot,.agy-orch-timeline-chip[data-verdict="partial"] .agy-orch-timeline-dot{background:var(--agy-warning-fg)}
.agy-orch-timeline-chip[data-verdict="fail"] .agy-orch-timeline-dot{background:var(--agy-danger-fg)}
.agy-orch-timeline-label{min-width:0;overflow-wrap:anywhere}
.agy-orch-timeline-verdict{font-weight:700}
.agy-orch-timeline-chip[data-verdict="pass"] .agy-orch-timeline-verdict{color:var(--agy-success-fg)}
.agy-orch-timeline-chip[data-verdict="fail"] .agy-orch-timeline-verdict{color:var(--agy-danger-fg)}
.agy-orch-timeline-chip[data-verdict="notes"] .agy-orch-timeline-verdict,.agy-orch-timeline-chip[data-verdict="stale"] .agy-orch-timeline-verdict,.agy-orch-timeline-chip[data-verdict="partial"] .agy-orch-timeline-verdict{color:var(--agy-warning-fg)}

/* v1.2.2 capsule / entry states */
.agy-pill-dots{display:inline-flex;align-items:center;gap:3px;flex:none}
.agy-pill-dot[data-kind="override"]{background:var(--agy-brand-bright)}
.agy-pill-dot-live{background:var(--agy-success-fg);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-pill-dot-gate{background:var(--agy-warning-fg)}
.agy-pill[data-live="true"]{border-color:var(--agy-success-border)}
.agy-pill[data-gate="true"]{border-color:var(--agy-warning-border)}
.agy-pill[data-placement]{max-width:260px}
.agy-pill[data-placement] .agy-pill-model{max-width:130px}
.agy-orch-entry-count{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;flex:none}

/* v1.2.2 command menu & narrow sidebar */
.agy-orch-sec-title,.agy-orch-sec-hint,.agy-orch-sub,.agy-orch-summary-row,.agy-orch-gate-next-title,.agy-orch-gate-next-advice,.agy-orch-repo-policy-text,.agy-orch-repo-policy-warn{min-width:0;overflow-wrap:anywhere}

/* ===== v1.2.3 polish: brand header, overview tiles, tier matrix, status bands ===== */
.agy-matrix{display:flex;flex-direction:column;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-1);overflow:hidden}
.agy-matrix-head{display:grid;grid-template-columns:128px minmax(0,1fr) 112px;gap:var(--agy-space-3);align-items:center;padding:var(--agy-space-2) var(--agy-space-4);border-bottom:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;letter-spacing:.08em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-tier{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-2)}
.agy-tier-row{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3) var(--agy-space-4);border:none;border-radius:0;background:transparent;transition:background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-tier-row:hover{background:var(--agy-bg-2)}
.agy-tier-row+.agy-tier-row{border-top:1px solid var(--agy-border-2)}
.agy-tier-line{display:grid;grid-template-columns:128px minmax(0,1fr) 112px;gap:var(--agy-space-3);align-items:start;min-width:0}
.agy-tier-enable{display:flex;align-items:center;gap:var(--agy-space-2);min-width:0;min-height:32px;font-size:var(--agy-fs-base);font-weight:700;color:var(--agy-text-1);cursor:pointer}
.agy-tier-row[data-enabled="false"] .agy-tier-enable{color:var(--agy-text-3)}
.agy-tier-name{min-width:0;overflow-wrap:anywhere}
.agy-tier-model-field,.agy-tier-effort-field{min-width:0}
.agy-tier-status{display:flex;flex-wrap:wrap;align-items:center;gap:var(--agy-space-1) var(--agy-space-3);padding-inline-start:24px}
.agy-tier-status-item{display:inline-flex;min-width:0}
.agy-tier-matrix-hints{display:flex;flex-direction:column;gap:2px}
.agy-preset-chip{height:30px;padding:0 var(--agy-space-3);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-sm)}
.agy-orch-tabs{display:flex;align-items:stretch;gap:var(--agy-space-1);margin:0;min-width:0}
.agy-orch-tab{flex:1 1 0;min-width:0;display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);height:36px;padding:0 var(--agy-space-3);border:none;border-radius:var(--agy-radius-md) var(--agy-radius-md) 0 0;background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-sm);font-weight:600;line-height:18px;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-tab:hover{color:var(--agy-text-1);background:var(--agy-brand-soft-2)}
.agy-orch-tab[aria-selected="true"]{color:var(--agy-brand);background:var(--agy-brand-soft-bg);font-weight:700}
.agy-orch-tab:focus-visible{outline:var(--agy-focus-ring);outline-offset:-2px;border-radius:var(--agy-radius-xs)}
.agy-orch-tab-label{min-width:0;overflow:hidden;text-overflow:ellipsis}
.agy-orch-tab-badge{display:inline-flex;align-items:center;justify-content:center;min-width:18px;height:18px;padding:0 var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-brand-fill);color:var(--agy-on-brand);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;flex:none}
.agy-orch-tab-badge[data-tone="danger"]{background:var(--agy-danger-fg);color:var(--agy-bg-1)}
.agy-orch-tab-live{width:6px;height:6px;border-radius:50%;background:var(--agy-success-fg);flex:none;animation:agy-pulse 1.4s ease-in-out infinite}
.agy-orch-tabpanel{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-tabpanel[hidden]{display:none!important}
.agy-orch-conclusion-grid,.agy-orch-config-grid{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-col-main,.agy-orch-col-side{display:flex;flex-direction:column;gap:var(--agy-space-4);min-width:0}
.agy-orch-usage-card{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--agy-space-1) var(--agy-space-3);padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);font-size:var(--agy-fs-sm);line-height:18px;box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-orch-usage-title{font-weight:700;color:var(--agy-text-1)}
.agy-orch-usage-bit{color:var(--agy-text-2);font-variant-numeric:tabular-nums}
.agy-orch-plan-progress{display:flex;flex-direction:column;gap:var(--agy-space-3)}
.agy-orch-dag{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);min-width:0}
.agy-orch-dag-head{display:flex;align-items:flex-start;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-dag-title-row{display:flex;align-items:center;flex-wrap:wrap;gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-1)}
.agy-orch-dag-status,.agy-orch-dag-node-status,.agy-orch-dag-review-verdict{display:inline-flex;align-items:center;padding:1px 6px;border-radius:var(--agy-radius-pill);border:1px solid var(--agy-border-2);background:var(--agy-bg-2);font-size:var(--agy-fs-2xs);font-weight:700;line-height:16px;white-space:nowrap}
.agy-orch-dag-status[data-status="completed"],.agy-orch-dag-node[data-status="completed"] .agy-orch-dag-node-status,.agy-orch-dag-review[data-verdict="pass"] .agy-orch-dag-review-verdict{color:var(--agy-success-fg);border-color:var(--agy-success-fg)}
.agy-orch-dag-status[data-status="failed"],.agy-orch-dag-status[data-status="cancelled"],.agy-orch-dag-node[data-status="failed"] .agy-orch-dag-node-status,.agy-orch-dag-node[data-status="review_failed"] .agy-orch-dag-node-status,.agy-orch-dag-node[data-status="blocked"] .agy-orch-dag-node-status,.agy-orch-dag-review[data-verdict="fail"] .agy-orch-dag-review-verdict{color:var(--agy-danger-fg);border-color:var(--agy-danger-fg)}
.agy-orch-dag-meta,.agy-orch-dag-hint,.agy-orch-dag-node-meta,.agy-orch-dag-node-agent,.agy-orch-dag-node-summary,.agy-orch-dag-review-summary{font-size:var(--agy-fs-xs);color:var(--agy-text-3);min-width:0;overflow-wrap:anywhere}
.agy-orch-dag-hint{line-height:16px}
.agy-orch-dag-cost{display:flex;flex-wrap:wrap;gap:var(--agy-space-2);font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-orch-dag-cost[data-budget="warn"]{color:var(--agy-warning-fg)}
.agy-orch-dag-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-dag-warnings{display:flex;flex-direction:column;gap:2px;font-size:var(--agy-fs-xs);color:var(--agy-warning-fg)}
.agy-orch-dag-layers{display:flex;flex-direction:column;gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-layer{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-layer-label{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-dag-nodes{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--agy-space-2);min-width:0}
.agy-orch-dag-node{display:flex;flex-direction:column;gap:4px;min-width:0;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2)}
.agy-orch-dag-node-head{display:flex;align-items:center;flex-wrap:wrap;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-node-glyph{flex:none;width:12px;text-align:center;color:var(--agy-text-3)}
.agy-orch-dag-node[data-status="completed"] .agy-orch-dag-node-glyph{color:var(--agy-success-fg)}
.agy-orch-dag-node[data-status="running"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="reviewing"] .agy-orch-dag-node-glyph{color:var(--agy-brand)}
.agy-orch-dag-node[data-status="failed"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="review_failed"] .agy-orch-dag-node-glyph,.agy-orch-dag-node[data-status="blocked"] .agy-orch-dag-node-glyph{color:var(--agy-danger-fg)}
.agy-orch-dag-node-id{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-dag-node-title{font-size:var(--agy-fs-sm);font-weight:600;color:var(--agy-text-1);min-width:0;overflow-wrap:anywhere}
.agy-orch-dag-review{display:flex;flex-wrap:wrap;align-items:center;gap:var(--agy-space-1);min-width:0}
.agy-orch-dag-review-label{font-size:var(--agy-fs-2xs);font-weight:700;color:var(--agy-text-3)}
.agy-orch-dag-node-summary{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-dag-node-error{font-size:var(--agy-fs-xs);color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-dag-integration{display:flex;flex-direction:column;gap:4px;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-sm);background:var(--agy-bg-2)}
.agy-orch-dag-block-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-todo-progress{display:flex;flex-direction:column;gap:var(--agy-space-1)}
.agy-orch-todo-progress-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2)}
.agy-orch-progressbar{height:8px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);overflow:hidden}
.agy-orch-progressbar-fill{display:block;height:100%;border-radius:inherit;background:var(--agy-gradient-brand)}
.agy-orch-plan-details{min-width:0}
.agy-orch-plan-summary{display:flex;align-items:center;gap:var(--agy-space-2);min-width:0;padding:var(--agy-space-1) 0;list-style:none;cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;line-height:18px;color:var(--agy-text-2);user-select:none}
.agy-orch-plan-summary::-webkit-details-marker{display:none}
.agy-orch-plan-summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-plan-summary-chev{display:inline-flex;align-items:center;justify-content:center;flex:none;color:var(--agy-text-3);transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-plan-details[open] .agy-orch-plan-summary-chev{transform:rotate(90deg)}
.agy-orch-plan-summary-title{min-width:0;overflow-wrap:anywhere}
.agy-orch-plan-details-body{display:flex;flex-direction:column;gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-orch-gate-unresolved{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-gate-review-link{font-size:var(--agy-fs-sm);font-weight:700}
.agy-orch-tab,.agy-orch-gate-review-link,.agy-orch-plan-summary{transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-tab-chip{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-sm)}

/* ===== responsive: settings container, dialog and panel container queries ===== */
@container agy-settings (max-width: 560px) {
.agy-matrix-head{display:none}
.agy-tier-line{grid-template-columns:minmax(0,1fr) 98px;gap:var(--agy-space-2);align-items:start}
.agy-tier-enable{grid-column:1/-1}
.agy-tier-status{padding-inline-start:0}
.agy-tier-effort-field .agy-select,.agy-tier-model-field .agy-input{height:36px}
.agy-group-summary{grid-template-columns:minmax(0,1fr)}
.agy-group-head{flex-wrap:wrap}
}
@container agy-settings (max-width: 420px) {
.agy-tier-line{grid-template-columns:minmax(0,1fr)}
.agy-tier-effort-field{grid-column:1}
}
@media (max-width:420px){.agy-metrics{grid-template-columns:minmax(0,1fr)}}
@container agy-quick (max-width: 560px) {
.agy-quick-scene-grid{grid-template-columns:minmax(0,1fr)}
.agy-quick-tier{grid-template-columns:minmax(0,1fr) 92px;row-gap:var(--agy-space-2)}
.agy-quick-tier-label{grid-column:1/-1}
}
@media (max-width:560px){.agy-quick-scene-grid{grid-template-columns:minmax(0,1fr)}.agy-quick-tier{grid-template-columns:minmax(0,1fr) 92px;row-gap:var(--agy-space-2)}.agy-quick-tier-label{grid-column:1/-1}}

@container agy-orch (max-width: 560px) {
.agy-orch-summary-usage{display:none}
}
@container agy-orch (min-width: 720px) {
.agy-orch-conclusion-grid[data-cols="2"]{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,.9fr);gap:var(--agy-space-4);align-items:start}
.agy-orch-config-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--agy-space-4);align-items:start}
}
@container agy-orch (max-width: 480px) {
.agy-orch{padding:0 12px 20px}
.agy-orch-top{margin:0 -12px;padding:12px 12px 0}
.agy-orch-tab{height:34px;padding:0 var(--agy-space-2);gap:var(--agy-space-1)}
.agy-orch-seat{gap:var(--agy-space-1) var(--agy-space-2);padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-seat-label{width:auto}
.agy-orch-seat .agy-orch-effort{margin-left:auto}
.agy-orch-gate{gap:var(--agy-space-1);padding:var(--agy-space-2)}
.agy-orch-reason{flex:1 1 100%;height:30px}
.agy-orch-call-detail{margin:0 var(--agy-space-1) var(--agy-space-2);padding:var(--agy-space-2)}
.agy-orch-gate-dir,.agy-orch-gate-file{padding:2px var(--agy-space-1)}
.agy-orch-plan-text{padding:var(--agy-space-2)}
.agy-orch-panel-sec{padding:var(--agy-space-3)}
}
@container agy-orch (max-width: 360px) {
.agy-orch{padding:0 10px 18px}
.agy-orch-top{margin:0 -10px;padding:10px 10px 0}
.agy-orch-tab{height:32px}
.agy-orch-sec-head{gap:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-seat{align-items:flex-start}
.agy-orch-seat-label{flex:1 1 auto}
.agy-orch-seat-model{order:4;flex:1 1 100%}
.agy-orch-call-state{margin-left:auto}
.agy-orch-gate-dir-meta,.agy-orch-gate-file-meta{flex:1 1 100%}
.agy-orch-reason{height:32px}
.agy-orch-sec-title{letter-spacing:0}
.agy-orch-summary-cost{max-width:100%;overflow-wrap:anywhere}
.agy-orch-controls{gap:var(--agy-space-1)}
.agy-orch-panel-sec{padding:var(--agy-space-2) var(--agy-space-3)}
}
@container agy-orch (max-width: 280px) {
.agy-orch{padding:0 8px 16px}
.agy-orch-top{margin:0 -8px;padding:8px 8px 0}
.agy-orch-tab{padding:0 var(--agy-space-1);font-size:var(--agy-fs-xs);gap:3px;height:30px}
.agy-orch-seat{padding:var(--agy-space-1)}
.agy-orch-gate{padding:var(--agy-space-2)}
.agy-orch-reason{height:34px}
.agy-orch-fact{padding:0 var(--agy-space-1)}
.agy-orch-gate-next{padding:var(--agy-space-1)}
}

/* ===== motion & accessibility ===== */
@media (prefers-reduced-motion:reduce){
[class^="agy-"],[class*=" agy-"]{animation:none!important;transition:none!important}
}
@media (forced-colors:active){
.agy-chip-on,.agy-pill-on,.agy-orch-seat[data-live="true"],.agy-orch-gate,.agy-scene-card-box[data-active="true"],.agy-orch-tab[aria-selected="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-pill-dot,.agy-pill-dot-live,.agy-pill-dot-gate,.agy-tool-live-dot,.agy-orch-live[data-live="true"],.agy-orch-activity-dot,.agy-orch-progressbar-fill,.agy-orch-tab-live{background:Highlight;forced-color-adjust:none}
.agy-tool-verdict,.agy-tool-sev,.agy-orch-sev,.agy-orch-verdict,.agy-orch-summary-gate,.agy-orch-tab-badge,.agy-orch-progressbar{border:1px solid CanvasText}
.agy-btn,.agy-orch-control,.agy-tool-abort,.agy-orch-copy,.agy-input,.agy-select,.agy-textarea,.agy-model-list{border-color:CanvasText}
.agy-doctor-glyph{forced-color-adjust:none}
}
/* ===== UX round: contents rail, actionable scene cards, review tools ===== */
/* Contents-rail interaction adapted from LeiBox Sailing Scroll Contents (Emir Ayaz). */
.agy-card>.agy-hero{position:relative;align-items:flex-start;padding:var(--agy-space-5);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-panel);background:var(--agy-hero-surface);overflow:hidden}
.agy-card>.agy-hero::after{content:"";position:absolute;inset-block-start:-42px;inset-inline-end:-34px;width:164px;height:164px;border:28px solid var(--agy-brand-soft-bg);border-radius:50%;opacity:.72;pointer-events:none}
.agy-card>.agy-hero>*{position:relative;z-index:1}
.agy-card>.agy-hero .agy-hero-icon{width:50px;height:50px;box-shadow:0 12px 28px var(--agy-shadow-brand)}
.agy-card>.agy-hero .agy-title{font-size:var(--agy-fs-hero);letter-spacing:-.035em}
.agy-hero-copy{gap:var(--agy-space-1)}
.agy-settings-nav{position:sticky;top:0;z-index:5;margin:calc(var(--agy-space-2) * -1) calc(var(--agy-card-pad) * -1) 0;padding:var(--agy-space-2) var(--agy-card-pad);border-block:1px solid var(--agy-border-2);background:var(--agy-nav-surface);backdrop-filter:blur(14px)}
.agy-settings-nav-inner{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2) var(--agy-space-3);flex-wrap:wrap}
.agy-settings-nav-rail{display:flex;align-items:center;gap:2px;flex:1 1 300px;min-width:0;padding:3px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);overflow-x:auto;scrollbar-width:none}
.agy-settings-nav-rail::-webkit-scrollbar{display:none}
.agy-settings-nav-item{display:inline-flex;align-items:center;gap:var(--agy-space-1);flex:0 0 auto;height:28px;padding:0 var(--agy-space-3);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-settings-nav-item:hover{background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-settings-nav-item[aria-current="step"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 2px 8px var(--agy-shadow-tint)}
.agy-settings-nav-item:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-settings-nav-meta{display:flex;align-items:center;gap:var(--agy-space-2);flex:0 1 auto;min-width:0;flex-wrap:wrap}
.agy-settings-nav-status{display:inline-flex;align-items:center;gap:var(--agy-space-1);font-size:var(--agy-fs-xs);line-height:16px;font-weight:600;color:var(--agy-text-3);white-space:nowrap}
.agy-settings-nav-status::before{content:"";flex:none;width:6px;height:6px;border-radius:50%;background:var(--agy-success-fg)}
.agy-settings-nav-status[data-tone="brand"]::before{background:var(--agy-brand-bright);animation:agy-pulse 1.4s ease-in-out infinite}
.agy-settings-nav-status[data-tone="brand"]{color:var(--agy-brand)}
.agy-settings-nav-status[data-tone="danger"]::before{background:var(--agy-danger-fg)}
.agy-settings-nav-status[data-tone="danger"]{color:var(--agy-danger-fg)}
.agy-settings-nav-toggle{height:26px}
.agy-group{scroll-margin-top:96px}
.agy-summary-item{transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-summary-item:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 6px 16px var(--agy-shadow-tint)}
.agy-overview-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding-top:var(--agy-space-1)}
.agy-overview-actions .agy-btn{height:30px}
.agy-overview-autosave{margin-inline-start:auto}
.agy-scene-presets{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-3);align-items:stretch;margin-top:var(--agy-space-2)}
.agy-preset-card{position:relative;display:flex;flex-direction:column;min-width:0;height:auto;min-height:0;overflow:hidden;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-card);background:var(--agy-bg-2);transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease)}
.agy-preset-card:has(.agy-preset-chip:hover:not(:disabled)){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);box-shadow:0 4px 12px var(--agy-shadow-tint)}
.agy-preset-card:has(.agy-preset-chip:focus-visible){outline:var(--agy-focus-ring);outline-offset:2px}
.agy-preset-card[data-active="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);box-shadow:0 0 0 2px var(--agy-brand-halo)}
.agy-preset-card[data-disabled="true"]{opacity:.65}
.agy-preset-card[data-disabled="true"] .agy-preset-chip:disabled{opacity:1}
.agy-preset-card .agy-preset-chip{position:static;display:flex;flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:1px;width:100%;height:auto!important;min-height:0!important;max-height:none!important;overflow:visible!important;padding:var(--agy-space-2) var(--agy-space-3) var(--agy-space-1)!important;border:none;border-radius:0;background:transparent;color:var(--agy-text-1);font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:var(--agy-lh-tight);letter-spacing:-.01em;white-space:normal;text-align:left;box-shadow:none;cursor:pointer;transition:color var(--agy-dur-fast) var(--agy-ease)}
.agy-preset-card .agy-preset-chip::before{content:"";position:absolute;inset:0;z-index:1;border-radius:var(--agy-radius-card)}
.agy-preset-card .agy-preset-chip:hover:not(:disabled){background:transparent;color:var(--agy-brand)}
.agy-preset-card .agy-preset-chip[data-active="true"]{color:var(--agy-brand)}
.agy-preset-card .agy-preset-chip:disabled{opacity:.6;cursor:not-allowed}
.agy-preset-card .agy-preset-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:-2px;border-radius:var(--agy-radius-xs)}
.agy-preset-card .agy-preset-chip[data-active="true"]::after{content:none}
.agy-preset-check{position:absolute;inset-block-start:var(--agy-space-2);inset-inline-end:var(--agy-space-3);z-index:2;display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border:1px solid var(--agy-border-1);border-radius:50%;background:var(--agy-bg-1);color:var(--agy-on-brand);pointer-events:none}
.agy-preset-check[data-checked="true"]{border-color:var(--agy-brand-bright);background:var(--agy-brand-bright)}
.agy-preset-tagline{font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:500;line-height:var(--agy-lh-base);color:var(--agy-text-2)}
.agy-preset-routes{display:flex;flex-direction:column;gap:1px;margin:0 var(--agy-space-3) var(--agy-space-2);padding-top:var(--agy-space-2);border-top:1px dashed var(--agy-border-2);font-family:var(--agy-font-sans);font-size:var(--agy-fs-xs);font-weight:500;line-height:1.5;letter-spacing:0;color:var(--agy-text-3)}
.agy-preset-route{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);min-width:0}
.agy-preset-route-label{flex:none;color:var(--agy-text-2)}
.agy-preset-route-model{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--agy-mono)}
@container agy-settings (max-width: 640px){
.agy-scene-presets{grid-template-columns:minmax(0,1fr)}
.agy-preset-routes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-preset-route{flex-direction:column;align-items:flex-start;gap:0}
.agy-preset-route-model{width:100%}
.agy-settings-nav-rail{flex-wrap:wrap;overflow-x:visible;border-radius:var(--agy-radius-md)}
.agy-settings-nav-item{flex:1 1 auto;justify-content:center}
.agy-settings-nav-meta{flex:1 1 100%;justify-content:space-between}
.agy-overview-autosave{flex:1 1 100%;margin-inline-start:0}
}

/* Tactile press feedback adapted from LeiBox Tactile Push Button (community submission by 少荃). */
.agy-btn-primary{box-shadow:inset 0 1px 0 var(--agy-emboss-highlight),0 8px 18px var(--agy-shadow-brand)}
.agy-btn-primary:active:not(:disabled){transform:translateY(1px) scale(.985);box-shadow:inset 0 2px 5px var(--agy-emboss-shade),0 3px 8px var(--agy-shadow-brand)}
.agy-quick-modal:focus{outline:none}
.agy-quick-save-preview{align-self:stretch}
.agy-quick-diff-line{display:block;width:100%;padding:var(--agy-space-1) var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font-family:var(--agy-mono);font-size:var(--agy-fs-xs);line-height:16px;text-align:left;cursor:pointer;overflow-wrap:anywhere;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-quick-diff-line:hover{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-quick-diff-line:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-quick-dirty-count{display:inline-flex;align-items:center;height:22px;padding:0 var(--agy-space-2);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;color:var(--agy-warning-fg);font-variant-numeric:tabular-nums}
.agy-quick-revert{height:26px}
.agy-quick-foot-actions{gap:var(--agy-space-3)}
.agy-quick-shortcut{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);font-weight:500;color:var(--agy-text-3);white-space:nowrap}
@container agy-quick (max-width: 560px){
.agy-quick-shortcut{display:none}
.agy-quick-foot-actions{flex:1 1 100%;justify-content:flex-end}
}

/* Review tools: search, severity chips and copy; process issues-only filter. */
.agy-orch-review-reportrow{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-export{height:24px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs)}
.agy-orch-review-export:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-orch-preflight{color:var(--agy-text-2)}
.agy-orch-redaction{color:var(--agy-warning-fg)}
.agy-orch-preflight-pending{display:flex;flex-direction:column;align-items:flex-start;gap:var(--agy-space-1);flex:1 1 100%;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg)}
.agy-orch-preflight-title{font-weight:600;color:var(--agy-warning-fg)}
.agy-orch-preflight-command{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-orch-review-tools{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2)}
.agy-orch-review-searchrow{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-search-icon{display:inline-flex;align-items:center;justify-content:center;flex:none;margin-inline-start:var(--agy-space-1);color:var(--agy-text-3)}
.agy-orch-review-search{flex:1 1 150px;min-width:0;height:30px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm)}
.agy-orch-review-search::placeholder{color:var(--agy-text-3)}
.agy-orch-review-search:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-orch-review-copyall{height:26px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs)}
.agy-orch-review-copyall:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-orch-sev-filters{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-sev-filter{display:inline-flex;align-items:center;height:24px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-sev-filter:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-orch-sev-filter[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-sev-filter[data-severity="blocker"][aria-pressed="true"],.agy-orch-sev-filter[data-severity="major"][aria-pressed="true"]{border-color:var(--agy-danger-border);background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-orch-sev-filter[data-severity="minor"][aria-pressed="true"],.agy-orch-sev-filter[data-severity="nit"][aria-pressed="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-sev-filter:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-review-resultrow{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-review-result{font-family:var(--agy-mono);font-size:var(--agy-fs-2xs);color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-orch-process-bar{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1)}
.agy-orch-process-label{font-size:var(--agy-fs-xs);font-weight:600;color:var(--agy-text-2)}
.agy-orch-process-chips{display:flex;align-items:center;gap:var(--agy-space-1);flex-wrap:wrap}
.agy-orch-process-chip{height:26px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-process-chip:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-orch-process-chip[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-process-chip:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-orch-config-hero{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-3);flex-wrap:wrap;padding:var(--agy-space-3) var(--agy-space-4);border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-panel);background:var(--agy-gradient-soft)}
.agy-orch-config-hero-copy{display:flex;flex-direction:column;gap:2px;flex:1 1 180px;min-width:0}
.agy-orch-config-hero-title{font-family:var(--agy-font-display);font-size:var(--agy-fs-md);font-weight:700;line-height:var(--agy-lh-tight);color:var(--agy-text-1)}
.agy-orch-config-hero-hint{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-text-2)}
.agy-orch-inactive-note{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-foot{flex-direction:row;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-copy-summary{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-orch-copy-summary:hover:not(:disabled){color:var(--agy-brand)}
@media (forced-colors:active){
.agy-settings-nav-item[aria-current="step"],.agy-preset-chip[data-active="true"],.agy-orch-sev-filter[aria-pressed="true"],.agy-orch-process-chip[aria-pressed="true"],.agy-orch-gate-viewtab[aria-pressed="true"],.agy-md-mode[aria-pressed="true"]{outline:2px solid Highlight;outline-offset:-1px}
}
/* ===== v1.2.5: review fix loop, resolved card, tool actions and copy feedback ===== */
.agy-orch-finding-fix{display:flex;flex-direction:column;gap:2px;margin-top:var(--agy-space-1);padding-top:var(--agy-space-1);border-top:1px dashed var(--agy-border-2);color:var(--agy-text-2);font-size:var(--agy-fs-xs);line-height:16px;overflow-wrap:anywhere}
.agy-orch-finding-fix-label{font-weight:700;color:var(--agy-success-fg)}
.agy-orch-finding-fix-clamped{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.agy-orch-finding-resolved{border-color:var(--agy-success-border);background:color-mix(in srgb,var(--agy-success-bg) 55%,var(--agy-bg-1))}
.agy-orch-resolved{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-2);border:1px solid var(--agy-success-border);border-radius:var(--agy-radius-md);background:color-mix(in srgb,var(--agy-success-bg) 42%,var(--agy-bg-1))}
.agy-orch-resolved-summary{display:flex;align-items:center;gap:var(--agy-space-2);cursor:pointer;font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-success-fg);list-style:none}
.agy-orch-resolved-summary::-webkit-details-marker{display:none}
.agy-orch-resolved-chev{display:inline-flex;transition:transform var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-resolved[open] .agy-orch-resolved-chev{transform:rotate(90deg)}
.agy-orch-resolved-summary:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
.agy-orch-resolved-check{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:50%;background:var(--agy-success-bg);color:var(--agy-success-fg);border:1px solid var(--agy-success-border)}
.agy-orch-resolved-body{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-resolved-mark{display:inline-flex;align-items:center;justify-content:center;flex:none;width:18px;height:18px;border-radius:50%;background:var(--agy-success-bg);color:var(--agy-success-fg);border:1px solid var(--agy-success-border)}
.agy-orch-review-copyfix{height:26px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);color:var(--agy-brand)}
.agy-orch-review-copyfix:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand)}
.agy-tool-head-actions{display:inline-flex;align-items:center;gap:var(--agy-space-1);margin-left:auto;flex:none}
.agy-tool-head-actions .agy-tool-abort{margin-left:0}
.agy-tool-open-panel{display:inline-flex;align-items:center;justify-content:center;gap:var(--agy-space-1);height:28px;padding:0 var(--agy-space-3);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-btn);background:var(--agy-bg-1);color:var(--agy-brand);font-family:inherit;font-size:var(--agy-fs-sm);font-weight:600;line-height:1.2;cursor:pointer;white-space:nowrap;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-tool-open-panel:hover:not(:disabled){background:var(--agy-brand-soft-2);border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-tool-open-panel:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-tool-open-panel:disabled{opacity:.55;cursor:not-allowed}
.agy-tool-actions{display:flex;justify-content:flex-end;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-tool-export{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-tool-export:hover:not(:disabled){color:var(--agy-brand)}
.agy-tool-copy{height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-tool-copy:hover:not(:disabled){color:var(--agy-brand)}
/* ===== v1.2.5: shared combobox, policy cards, settings filter, doctor filter and usage bars ===== */
.agy-model-input-row{display:flex;align-items:center;gap:var(--agy-space-1);position:relative;min-width:0}
.agy-model-input-row .agy-input{flex:1 1 auto;min-width:0;padding-inline-end:28px}
.agy-model-clear{position:absolute;inset-inline-end:4px;top:50%;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-model-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-model-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-effort-lock{display:inline-block;max-width:100%;height:18px;line-height:16px;padding:0 var(--agy-space-2);border:1px solid var(--agy-info-border);border-radius:var(--agy-radius-pill);background:var(--agy-info-bg);color:var(--agy-info-fg);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}
.agy-tier-effort-field,.agy-quick-effort-field{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-quick-tier[data-focused="true"]{outline:2px solid var(--agy-brand);outline-offset:2px;border-radius:var(--agy-radius-sm);background:var(--agy-brand-soft-bg)}
.agy-quick-sec-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-scope-badge{display:inline-flex;align-items:center;height:18px;padding:0 var(--agy-space-2);border:1px solid var(--agy-info-border);border-radius:var(--agy-radius-pill);background:var(--agy-info-bg);color:var(--agy-info-fg);font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap}
.agy-quick-foot-danger{display:flex;align-items:center;justify-content:flex-start;gap:var(--agy-space-2);flex-wrap:wrap;padding-top:var(--agy-space-1);border-top:1px solid var(--agy-border-2)}
.agy-quick-reset{height:24px}
.agy-quick-switch-global{align-self:flex-start;height:24px;padding:0 var(--agy-space-2);font-size:var(--agy-fs-2xs)}
.agy-orch-confirm{flex-basis:100%;display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2);border:1px solid var(--agy-danger-border);border-radius:var(--agy-radius-md);background:var(--agy-danger-bg)}
.agy-orch-confirm-text{flex:1 1 200px;color:var(--agy-danger-fg);font-size:var(--agy-fs-xs);line-height:16px}
.agy-policy-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--agy-space-3)}
.agy-policy-grid>.agy-row-label{grid-column:1/-1}
.agy-policy-card{display:flex;flex-direction:column;gap:var(--agy-space-2);padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);min-width:0}
.agy-policy-card-title{font-size:var(--agy-fs-sm);font-weight:700;color:var(--agy-text-1)}
.agy-policy-badge{display:inline-flex;align-items:center;padding:1px var(--agy-space-2);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-pill);background:var(--agy-warning-bg);color:var(--agy-warning-fg);font-size:var(--agy-fs-2xs);font-weight:700;white-space:nowrap}
.agy-policy-warn{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-warning-fg);overflow-wrap:anywhere}
.agy-policy-check-block{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-settings-filter-wrap{position:relative;display:flex;align-items:center;gap:var(--agy-space-1);min-width:150px;flex:1 1 180px;max-width:280px}
.agy-settings-filter-icon{position:absolute;left:var(--agy-space-2);display:inline-flex;color:var(--agy-text-3);pointer-events:none}
.agy-settings-filter{width:100%;height:26px;padding:0 26px 0 24px;border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-1);font-family:inherit;font-size:var(--agy-fs-xs)}
.agy-settings-filter::-webkit-search-cancel-button{-webkit-appearance:none;display:none}
.agy-settings-filter::-webkit-search-decoration{display:none}
.agy-settings-filter:focus-visible{outline:none;border-color:var(--agy-brand-bright);box-shadow:0 0 0 3px var(--agy-focus-halo)}
.agy-settings-filter-clear{position:absolute;right:var(--agy-space-1);display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:none;border-radius:50%;background:transparent;color:var(--agy-text-3);cursor:pointer}
.agy-settings-filter-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-settings-filter-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-settings-filter-count{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);white-space:nowrap}
.agy-filter-empty{padding:var(--agy-space-3);border:1px dashed var(--agy-border-2);border-radius:var(--agy-radius-md);text-align:center}
.agy-group[hidden]{display:none}
.agy-group.agy-filter-hit{border-color:var(--agy-brand-soft-border)}
.agy-field.agy-filter-hit,.agy-check.agy-filter-hit{padding:var(--agy-space-1);border-radius:var(--agy-radius-xs);background:color-mix(in srgb,var(--agy-brand-soft-bg) 60%,var(--agy-bg-1));box-shadow:inset 2px 0 0 var(--agy-brand)}
.agy-doctor-filter{display:inline-flex;align-items:center;height:25px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font-family:inherit;font-size:var(--agy-fs-2xs);font-weight:600;white-space:nowrap;cursor:pointer}
.agy-doctor-filter:hover{border-color:var(--agy-border-strong);color:var(--agy-text-1)}
.agy-doctor-filter[aria-pressed="true"]{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-doctor-filter:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-doctor-advice-row{display:flex;align-items:flex-start;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-doctor-copy-cmd{height:22px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);font-size:var(--agy-fs-2xs);color:var(--agy-text-2)}
.agy-doctor-copy-cmd:hover:not(:disabled){border-color:var(--agy-brand-soft-border);color:var(--agy-brand)}
.agy-usage-bars{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-2)}
.agy-usage-bar-row{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-usage-bar-head{display:flex;align-items:center;justify-content:space-between;gap:var(--agy-space-2);font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-usage-bar-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.agy-usage-bar-pct{font-family:var(--agy-mono);font-variant-numeric:tabular-nums;white-space:nowrap}
.agy-usage-bar{height:6px;border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);overflow:hidden}
.agy-usage-bar-fill{display:block;height:100%;border-radius:inherit;background:var(--agy-brand-bright)}
.agy-usage-bar[data-tone="warn"] .agy-usage-bar-fill,.agy-usage-bar[data-tone="over"] .agy-usage-bar-fill{background:var(--agy-warning-fg)}
.agy-usage-bar[data-tone="info"] .agy-usage-bar-fill{background:var(--agy-brand)}
/* ===== v1.2.5: clickable overview tiles, doctor filter state and process usage bars ===== */
.agy-summary-item{appearance:none;font:inherit;color:inherit;text-align:left;cursor:pointer;transition:border-color var(--agy-dur-fast) var(--agy-ease),box-shadow var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-summary-item:hover{border-color:var(--agy-brand-soft-border);box-shadow:0 6px 16px var(--agy-shadow-tint)}
.agy-summary-item:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-summary-item[data-tone="ok"]{border-color:var(--agy-success-border)}
.agy-summary-item[data-tone="ok"] .agy-summary-value{color:var(--agy-success-fg)}
.agy-summary-item[data-tone="warning"]{border-color:var(--agy-warning-border);background:color-mix(in srgb,var(--agy-warning-bg) 55%,var(--agy-bg-1))}
.agy-summary-item[data-tone="warning"] .agy-summary-value{color:var(--agy-warning-fg)}
.agy-summary-item[data-tone="danger"]{border-color:var(--agy-danger-border);background:color-mix(in srgb,var(--agy-danger-bg) 55%,var(--agy-bg-1))}
.agy-summary-item[data-tone="danger"] .agy-summary-value{color:var(--agy-danger-fg)}
.agy-summary-item[data-tone="success"]{border-color:var(--agy-success-border)}
.agy-summary-item[data-tone="success"] .agy-summary-value{color:var(--agy-success-fg)}
.agy-doctor-filter-on{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-usage-bars{flex:1 1 100%;margin-top:var(--agy-space-1)}
/* ===== compact density: tighten type, spacing and controls without changing palette tokens ===== */
.agy-card,.agy-overlay,.agy-pill,.agy-orch-pill,.agy-orch,.agy-orch-status,.agy-tool,.agy-orch-settings,.agy-orch-tab-chip,.agy-model-list{
--agy-space-1:3px;
--agy-space-2:6px;
--agy-space-3:9px;
--agy-space-4:12px;
--agy-space-5:15px;
--agy-space-6:18px;
--agy-card-pad:clamp(14px,2vw,18px);
--agy-section-gap:clamp(14px,1.8vw,18px);
--agy-fs-2xs:10px;
--agy-fs-xs:10px;
--agy-fs-sm:11px;
--agy-fs-base:12px;
--agy-fs-md:13px;
--agy-fs-lg:14px;
--agy-fs-xl:16px;
--agy-fs-hero:clamp(19px,2vw,22px);
--agy-lh-base:1.55;
--agy-lh-loose:1.6;
}
.agy-card{gap:var(--agy-section-gap);padding:var(--agy-card-pad)}
.agy-card>.agy-hero{padding:var(--agy-space-4)}
.agy-card>.agy-hero::after{inset-block-start:-30px;inset-inline-end:-26px;width:120px;height:120px;border-width:20px}
.agy-card>.agy-hero .agy-hero-icon{width:40px;height:40px}
.agy-hero-copy{gap:0}
.agy-settings-nav{padding:var(--agy-space-2) var(--agy-card-pad)}
.agy-settings-nav-rail{padding:2px}
.agy-settings-nav-item{height:24px;padding:0 var(--agy-space-2)}
.agy-settings-nav-toggle{height:22px;padding:0 var(--agy-space-2)}
.agy-group-head{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-group-body{padding:var(--agy-space-3)}
.agy-group-title{line-height:20px}
.agy-group-hint{line-height:16px}
.agy-group-chev{width:20px;height:20px}
.agy-summary-item{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-summary-label{line-height:14px}
.agy-summary-value{line-height:17px}
.agy-overview-actions .agy-btn{height:26px}
.agy-input,.agy-select{height:30px;padding:0 var(--agy-space-2)}
.agy-textarea{min-height:52px;padding:var(--agy-space-1) var(--agy-space-2)}
.agy-btn,.agy-btn-md{height:28px;padding:0 var(--agy-space-3)}
.agy-btn-sm,.agy-orch-control,.agy-tool-abort,.agy-orch-copy{height:25px;padding:0 var(--agy-space-2)}
.agy-tool-open-panel{height:25px;padding:0 var(--agy-space-2)}
.agy-pill,.agy-orch-pill{height:26px;padding:0 var(--agy-space-2)}
.agy-close{width:28px;height:28px;top:var(--agy-space-2);inset-inline-end:var(--agy-space-3)}
.agy-title,.agy-quick-title{font-size:var(--agy-fs-lg)}
.agy-card>.agy-hero .agy-title{font-size:var(--agy-fs-hero)}
.agy-quick-head-icon{width:30px;height:30px}
.agy-quick-modal{width:min(620px,100%);gap:var(--agy-space-3)}
.agy-modal{padding:var(--agy-space-5)}
.agy-quick-foot{margin:0 calc(var(--agy-space-5) * -1);padding:var(--agy-space-2) var(--agy-space-5) var(--agy-space-3)}
.agy-quick-foot-actions{gap:var(--agy-space-2)}
.agy-quick-save-preview{padding:var(--agy-space-2) var(--agy-space-3)}
.agy-quick-dirty-count{height:20px}
.agy-quick-revert{height:24px}
@container agy-quick (min-width: 561px){
.agy-quick-tier{grid-template-columns:96px minmax(0,1fr) 92px;gap:var(--agy-space-2)}
}
@container agy-settings (min-width: 561px){
.agy-matrix-head,.agy-tier-line{grid-template-columns:106px minmax(0,1fr) 96px}
}
.agy-orch{gap:var(--agy-space-3);padding:0 12px 18px}
.agy-orch-top{gap:var(--agy-space-1);margin:0 -12px;padding:10px 12px 0}
.agy-orch-panel-sec{padding:var(--agy-space-3)}
.agy-orch-tabpanel{gap:var(--agy-space-3)}
.agy-orch-tab{height:30px;line-height:16px}
.agy-orch-seat{padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-review-tools{padding:var(--agy-space-2)}
.agy-orch-review-search,.agy-orch-reason{height:28px}
.agy-orch-process-chip,.agy-orch-sev-filter{height:22px}
.agy-orch-activity{padding:var(--agy-space-1) var(--agy-space-2)}
.agy-orch-config-hero{padding:var(--agy-space-2) var(--agy-space-3)}
@media (max-width: 560px){
.agy-settings-nav-item{height:26px}
.agy-quick-foot{padding-bottom:var(--agy-space-3)}
}
@supports not (container-type: inline-size){
@media (max-width: 640px){
.agy-scene-presets{grid-template-columns:minmax(0,1fr)}
.agy-preset-routes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2);padding-top:var(--agy-space-1)}
.agy-preset-route{flex-direction:column;align-items:flex-start;gap:0}
.agy-preset-route-model{width:100%}
}
}

/* ===== v1.2.6: capsule popover, stacked metadata, compact top and card-framed numbered step list ===== */
.agy-pill-wrap{position:relative;display:inline-flex;align-items:center;max-width:100%}
.agy-pill-flash{display:inline-flex;align-items:center;height:18px;padding:0 var(--agy-space-2);border:1px solid var(--agy-success-border);border-radius:var(--agy-radius-pill);background:var(--agy-success-bg);color:var(--agy-success-fg);font-size:var(--agy-fs-2xs);font-weight:700;white-space:nowrap}
.agy-pill-popover{position:absolute;top:calc(100% + var(--agy-space-2));inset-inline-start:0;z-index:2147482000;display:flex;flex-direction:column;gap:var(--agy-space-3);width:280px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-1);box-shadow:0 18px 44px var(--agy-shadow-pop);color:var(--agy-text-1);font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);line-height:var(--agy-lh-base);animation:agy-rise-in var(--agy-dur) var(--agy-ease) both}
.agy-pill-wrap[data-placement="header"]>.agy-pill-popover{inset-inline-start:auto;inset-inline-end:0}
.agy-pill-popover:focus{outline:none}
.agy-pill-pop-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);min-width:0}
.agy-pill-pop-title{font-weight:700;color:var(--agy-text-1);min-width:0;overflow-wrap:anywhere}
.agy-pill-pop-hint{font-size:var(--agy-fs-2xs);color:var(--agy-text-3);white-space:nowrap}
.agy-pill-legend{display:flex;align-items:center;gap:var(--agy-space-1) var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-pill-legend-item{display:inline-flex;align-items:center;gap:var(--agy-space-1);padding:1px var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);opacity:.55}
.agy-pill-legend-item[data-on="true"]{opacity:1;border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-text-1)}
.agy-pill-legend-item[data-kind="override"] .agy-pill-dot{background:var(--agy-brand-bright)}
.agy-pill-legend-item[data-kind="live"] .agy-pill-dot{background:var(--agy-success-fg)}
.agy-pill-legend-item[data-kind="gate"] .agy-pill-dot{background:var(--agy-warning-fg)}
.agy-pill-switch{justify-content:space-between;width:100%}
.agy-pill-scenes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--agy-space-2)}
.agy-pill-scene{display:inline-flex;align-items:center;justify-content:center;min-width:0;height:28px;padding:0 var(--agy-space-2);border:1px solid var(--agy-border-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-xs);font-weight:600;line-height:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-pill-scene:hover:not(:disabled){border-color:var(--agy-border-strong);color:var(--agy-text-1);background:var(--agy-bg-2)}
.agy-pill-scene[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-pill-scene:disabled{opacity:.55;cursor:not-allowed}
.agy-pill-scene:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-pill-pop-actions{display:flex;flex-direction:column;gap:var(--agy-space-1);padding-top:var(--agy-space-1);border-top:1px solid var(--agy-border-2)}
.agy-pill-action{display:inline-flex;align-items:center;justify-content:flex-start;height:28px;padding:0 var(--agy-space-2);border:1px solid transparent;border-radius:var(--agy-radius-xs);background:transparent;color:var(--agy-text-2);font:inherit;font-family:var(--agy-font-sans);font-size:var(--agy-fs-sm);font-weight:600;text-align:left;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-pill-action:hover:not(:disabled){border-color:var(--agy-brand-soft-border);background:var(--agy-bg-2);color:var(--agy-text-1)}
.agy-pill-action-primary{color:var(--agy-brand)}
.agy-pill-action:disabled{opacity:.5;cursor:not-allowed}
.agy-pill-action:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}

.agy-meta-stack{display:inline-flex;align-items:center;justify-content:flex-end;gap:var(--agy-space-1);min-width:0;max-width:100%}
.agy-meta-stack>*{transition:margin-inline-start var(--agy-dur) var(--agy-ease)}
.agy-orch-finding-meta{flex:none;align-self:flex-start;max-width:100%}
.agy-orch-seat-meta{flex:0 0 auto}
.agy-orch-evolution[data-evolution="persisted"]{background:var(--agy-bg-1)}
.agy-meta-stack:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px;border-radius:var(--agy-radius-xs)}
@container agy-orch (max-width: 360px){
.agy-meta-stack:not(.agy-orch-seat-meta):not([data-open="true"]):not(:hover):not(:focus-within):not(:focus)>*+*{margin-inline-start:calc(var(--agy-space-2) * -1)}
.agy-orch-seat-meta .agy-orch-src{padding:1px var(--agy-space-1);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1)}
.agy-orch-seat:not(:hover):not(:focus-visible):not(:focus-within) .agy-orch-seat-meta:not([data-open="true"])>*+*{margin-inline-start:calc(var(--agy-space-2) * -1)}
.agy-orch-seat:hover .agy-orch-seat-meta>*+*,.agy-orch-seat:focus-visible .agy-orch-seat-meta>*+*,.agy-orch-seat:focus-within .agy-orch-seat-meta>*+*,.agy-orch-seat-meta[data-open="true"]>*+*{margin-inline-start:0}
}

.agy-orch-compactstatus{display:none;align-items:center;gap:var(--agy-space-2);min-width:0;flex:0 1 auto;max-width:42%}
.agy-orch-top[data-compact="true"]{flex-direction:row;align-items:center;gap:var(--agy-space-2);padding-top:var(--agy-space-1);padding-bottom:var(--agy-space-1)}
.agy-orch-top[data-compact="true"] .agy-orch-summary{display:none}
.agy-orch-top[data-compact="true"] .agy-orch-compactstatus{display:inline-flex}
.agy-orch-top[data-compact="true"] .agy-orch-tabs{flex:1 1 auto;min-width:0}
.agy-orch-top[data-compact="true"] .agy-orch-tab{height:28px}
.agy-orch-compactstatus .agy-orch-summary-gate{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}

.agy-orch-filterbar{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:nowrap;min-width:0;overflow-x:auto;scrollbar-width:none;padding-bottom:1px}
.agy-orch-filterbar::-webkit-scrollbar{display:none}
.agy-orch-filterbar .agy-orch-filters,.agy-orch-filterbar .agy-orch-sev-filters{flex:0 0 auto;flex-wrap:nowrap}
.agy-orch-review-searchwrap{position:relative;display:flex;align-items:center;flex:1 1 150px;min-width:0}
.agy-orch-review-searchwrap .agy-orch-review-search-icon{position:absolute;left:var(--agy-space-2);z-index:1;margin:0;pointer-events:none}
.agy-orch-review-searchwrap .agy-orch-review-search{flex:1 1 auto;width:100%;padding-inline-start:26px;padding-inline-end:28px}
.agy-orch-review-search::-webkit-search-cancel-button,.agy-orch-review-search::-webkit-search-decoration{-webkit-appearance:none;display:none}
.agy-orch-review-search-clear{position:absolute;inset-inline-end:4px;display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:1px solid transparent;border-radius:50%;background:transparent;color:var(--agy-text-3);cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-orch-review-search-clear:hover{background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-orch-review-search-clear:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}

/* ===== v1.2.6: running beam, capsule switches, accordion and segmented controls ===== */
@property --agy-beam-angle{syntax:"<angle>";inherits:false;initial-value:0deg}
@keyframes agy-border-beam{to{--agy-beam-angle:360deg}}
.agy-orch-activity[data-live="true"],.agy-orch-seat[data-live="true"]{position:relative;isolation:isolate}
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{content:"";position:absolute;inset:0;z-index:0;border-radius:inherit;padding:1px;background:var(--agy-beam);-webkit-mask:var(--agy-beam-mask);mask:var(--agy-beam-mask);-webkit-mask-composite:xor;mask-composite:exclude;animation:agy-border-beam 2.8s linear infinite;pointer-events:none}
.agy-orch-activity[data-live="true"]>*,.agy-orch-seat[data-live="true"]>*{position:relative;z-index:1}

.agy-switch{display:inline-flex;align-items:center;gap:var(--agy-space-2);min-width:0}
.agy-switch-inline{display:inline-flex}
.agy-switch>input[type="checkbox"]{appearance:none;-webkit-appearance:none;position:relative;flex:none;width:30px;height:18px;margin:0;border:1px solid var(--agy-border-strong);border-radius:var(--agy-radius-pill);background:var(--agy-bg-3);accent-color:transparent;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease)}
.agy-switch>input[type="checkbox"]::after{content:"";position:absolute;top:1px;inset-inline-start:1px;width:14px;height:14px;border-radius:50%;background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-tint);transition:transform var(--agy-dur-fast) var(--agy-ease),background-color var(--agy-dur-fast) var(--agy-ease)}
.agy-switch>input[type="checkbox"]:checked{background:var(--agy-brand-fill);border-color:transparent}
.agy-switch>input[type="checkbox"]:checked::after{transform:translateX(12px);background:var(--agy-on-brand)}
.agy-switch>input[type="checkbox"]:focus-visible{outline:var(--agy-focus-ring);outline-offset:2px}
.agy-switch>input[type="checkbox"]:disabled{opacity:.55;cursor:not-allowed}

.agy-accordion-body{display:grid;grid-template-rows:1fr;overflow:hidden;animation:agy-accordion-open var(--agy-dur) var(--agy-ease) both}
.agy-accordion-inner{display:flex;flex-direction:column;gap:var(--agy-space-3);min-height:0;min-width:0}
.agy-orch-sec-body.agy-accordion-body{padding:2px;margin:-2px}
.agy-orch-sec-body.agy-accordion-body .agy-accordion-inner{gap:var(--agy-space-2)}
@keyframes agy-accordion-open{from{grid-template-rows:0fr;opacity:0}to{grid-template-rows:1fr;opacity:1}}

.agy-effort-control{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0;width:100%}
.agy-effort-segments{display:none;align-items:center;gap:2px;min-width:0;padding:2px;border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);overflow-x:auto;scrollbar-width:none}
.agy-effort-segments::-webkit-scrollbar{display:none}
.agy-effort-segment{flex:1 1 auto;height:22px;padding:0 var(--agy-space-1);border:1px solid transparent;border-radius:var(--agy-radius-pill);background:transparent;color:var(--agy-text-2);font:inherit;font-size:var(--agy-fs-2xs);font-weight:600;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color var(--agy-dur-fast) var(--agy-ease),border-color var(--agy-dur-fast) var(--agy-ease),color var(--agy-dur-fast) var(--agy-ease)}
.agy-effort-segment:hover:not(:disabled){background:var(--agy-bg-3);color:var(--agy-text-1)}
.agy-effort-segment[aria-pressed="true"]{border-color:var(--agy-brand-soft-border);background:var(--agy-bg-1);color:var(--agy-brand);box-shadow:0 1px 2px var(--agy-shadow-xs)}
.agy-effort-segment:disabled{opacity:.55;cursor:not-allowed}
.agy-effort-segment:focus-visible{outline:var(--agy-focus-ring);outline-offset:1px}
.agy-effort-control>.agy-effort-select{display:block}
@container agy-quick (min-width: 561px){
.agy-quick-tier{grid-template-columns:96px minmax(0,1fr) 252px}
.agy-effort-control>.agy-effort-segments{display:flex}
.agy-effort-control>.agy-effort-select{display:none}
}
@container agy-settings (min-width: 700px){
.agy-matrix-head,.agy-tier-line{grid-template-columns:106px minmax(0,1fr) 252px}
.agy-effort-control>.agy-effort-segments{display:flex}
.agy-effort-control>.agy-effort-select{display:none}
}

.agy-quick-scope{position:relative;display:inline-grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.agy-quick-scope::before{content:"";position:absolute;top:3px;bottom:3px;inset-inline-start:3px;width:calc(50% - 4px);box-sizing:border-box;border:1px solid var(--agy-brand-soft-border);border-radius:var(--agy-radius-pill);background:var(--agy-bg-1);box-shadow:0 1px 2px var(--agy-shadow-xs);transition:transform var(--agy-dur) var(--agy-ease);pointer-events:none}
.agy-quick-scope[data-scope="global"]::before{transform:translateX(calc(100% + 2px))}
.agy-scope-option{position:relative;z-index:1;flex:1 1 0}
.agy-scope-option[aria-pressed="true"]{border-color:transparent;background:transparent;box-shadow:none;color:var(--agy-brand)}

.agy-orch-tabs{position:relative}
.agy-orch-tabs::before{content:"";position:absolute;left:0;bottom:0;width:calc((100% - 2 * var(--agy-space-1)) / 3);height:2px;border-radius:var(--agy-radius-pill);background:var(--agy-brand-bright);transition:transform var(--agy-dur) var(--agy-ease);pointer-events:none}
.agy-orch-tabs:has(.agy-orch-tab[data-tab="process"][aria-selected="true"])::before{transform:translateX(calc(100% + var(--agy-space-1)))}
.agy-orch-tabs:has(.agy-orch-tab[data-tab="config"][aria-selected="true"])::before{transform:translateX(calc(200% + 2 * var(--agy-space-1)))}

@media (prefers-reduced-motion:reduce){
.agy-switch>input[type="checkbox"],.agy-switch>input[type="checkbox"]::after,.agy-quick-scope::before,.agy-orch-tabs::before{transition:none}
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{display:none}
.agy-orch-activity[data-live="true"]{border-color:var(--agy-brand-bright)}
.agy-orch-seat[data-live="true"]{outline:1px solid var(--agy-brand-bright);outline-offset:-1px}
}
@media (forced-colors:active){
.agy-orch-activity[data-live="true"]::before,.agy-orch-seat[data-live="true"]::before{display:none}
.agy-orch-activity[data-live="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-switch>input[type="checkbox"]::after{background:CanvasText;forced-color-adjust:none}
.agy-switch>input[type="checkbox"]:checked::after{background:HighlightText}
.agy-effort-segment[aria-pressed="true"],.agy-pill-scene[aria-pressed="true"]{outline:2px solid Highlight;outline-offset:-1px}
.agy-orch-step-role,.agy-orch-call-tier,.agy-orch-review-search-clear,.agy-pill-scene,.agy-pill-action,.agy-effort-segment,.agy-switch>input[type="checkbox"]{border:1px solid CanvasText}
.agy-switch>input[type="checkbox"]:checked{background:Highlight;forced-color-adjust:none}
}

/* ===== v1.5.0: review loop, structured plan and false-positive feedback ===== */
.agy-orch-profile-badge,.agy-orch-dispute,.agy-orch-downgraded{display:inline-flex;align-items:center;height:16px;padding:0 var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-pill);background:var(--agy-bg-2);color:var(--agy-text-2);font-size:var(--agy-fs-2xs);font-weight:700;line-height:1;white-space:nowrap}
.agy-orch-profile-badge{border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg);color:var(--agy-brand)}
.agy-orch-dispute[data-status="upheld"],.agy-orch-downgraded{color:var(--agy-warning-fg);border-color:var(--agy-warning-border);background:var(--agy-warning-bg)}
.agy-orch-dispute[data-status="withdrawn"]{color:var(--agy-success-fg);border-color:var(--agy-success-border);background:var(--agy-success-bg)}
.agy-orch-finding-actions{display:flex;flex-direction:column;gap:var(--agy-space-1);flex:none}
.agy-orch-insert-draft,.agy-orch-false-positive,.agy-orch-fp-adopt,.agy-orch-fp-confirm-action,.agy-orch-fp-cancel,.agy-orch-sync-todos{white-space:nowrap}
.agy-orch-insert-draft,.agy-orch-fp-adopt,.agy-orch-sync-todos{color:var(--agy-brand);border-color:var(--agy-brand-soft-border);background:var(--agy-brand-soft-bg)}
.agy-orch-false-positive,.agy-orch-fp-cancel{color:var(--agy-warning-fg);border-color:var(--agy-warning-border)}
.agy-orch-fp-confirm-action{color:var(--agy-on-brand);border-color:transparent;background:var(--agy-brand-fill)}
.agy-orch-action-error,.agy-orch-control-error{font-size:var(--agy-fs-xs);line-height:16px;color:var(--agy-danger-fg);overflow-wrap:anywhere}
.agy-orch-withdrawn,.agy-orch-acceptance,.agy-orch-false-positives,.agy-orch-fp-suggestion,.agy-orch-fp-confirm{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:16px}
.agy-orch-withdrawn{border-color:var(--agy-success-border);background:color-mix(in srgb,var(--agy-success-bg) 45%,var(--agy-bg-1))}
.agy-orch-withdrawn-head,.agy-orch-acceptance-head,.agy-orch-fp-head{font-weight:700;color:var(--agy-text-2)}
.agy-orch-withdrawn-item,.agy-orch-acceptance-item,.agy-orch-fp-suggestion,.agy-orch-plan-step,.agy-orch-plan-acceptance-item,.agy-orch-plan-risk{display:flex;flex-direction:column;gap:2px;min-width:0}
.agy-orch-withdrawn-loc,.agy-orch-acceptance-id,.agy-orch-plan-step-id,.agy-orch-plan-acceptance-id{font-family:var(--agy-mono);color:var(--agy-text-3)}
.agy-orch-withdrawn-reason,.agy-orch-plan-step-detail,.agy-orch-plan-risk-mitigation{color:var(--agy-text-3)}
.agy-orch-acceptance-item{flex-direction:row;flex-wrap:wrap;align-items:baseline;gap:var(--agy-space-1)}
.agy-orch-acceptance-item[data-status="met"] .agy-orch-acceptance-status{color:var(--agy-success-fg)}
.agy-orch-acceptance-item[data-status="unmet"] .agy-orch-acceptance-status{color:var(--agy-danger-fg)}
.agy-orch-acceptance-item[data-status="uncovered"] .agy-orch-acceptance-status{color:var(--agy-warning-fg)}
.agy-orch-fp-problem{font-weight:600;color:var(--agy-text-1)}
.agy-orch-fp-suggestions{display:flex;flex-direction:column;gap:var(--agy-space-2)}
.agy-orch-fp-suggestion{border-color:var(--agy-border-2);background:var(--agy-bg-1)}
.agy-orch-fp-confirm{border-color:var(--agy-warning-border);background:var(--agy-warning-bg);color:var(--agy-warning-fg)}
.agy-orch-fp-confirm-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap}
.agy-orch-fp-result{font-size:var(--agy-fs-xs);color:var(--agy-success-fg)}
.agy-orch-plan-steps,.agy-orch-plan-acceptance,.agy-orch-plan-risks{display:flex;flex-direction:column;gap:var(--agy-space-1);margin-top:var(--agy-space-2)}
.agy-orch-plan-block-title{font-size:var(--agy-fs-2xs);font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--agy-text-3)}
.agy-orch-plan-step,.agy-orch-plan-risk{padding:var(--agy-space-1) var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-2)}
.agy-orch-plan-step-title{font-weight:600;color:var(--agy-text-1)}
.agy-orch-plan-acceptance-item{flex-direction:row;flex-wrap:wrap;gap:var(--agy-space-2)}
.agy-orch-sync-todos{align-self:flex-start;margin-top:var(--agy-space-2)}
.agy-quick-refresh-note{color:var(--agy-success-fg)}
.agy-tool-finding-actions{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;margin-top:var(--agy-space-1)}
/* ===== v1.6.0: quota, conversation hygiene, quality trend and agent templates ===== */
.agy-notice{padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-md);background:var(--agy-bg-2);font-size:var(--agy-fs-xs);line-height:18px;overflow-wrap:anywhere}
.agy-notice-err{border-color:var(--agy-danger-border);background:var(--agy-danger-bg);color:var(--agy-danger-fg)}
.agy-confirm-row{display:flex;align-items:center;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-2) var(--agy-space-3);border:1px solid var(--agy-warning-border);border-radius:var(--agy-radius-md);background:var(--agy-warning-bg);font-size:var(--agy-fs-xs);color:var(--agy-warning-fg)}
.agy-confirm-text{flex:1 1 220px;min-width:0;overflow-wrap:anywhere}
.agy-quota-body,.agy-conversations-body,.agy-agents-result,.agy-conversations-summary{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-quota-account{font-size:var(--agy-fs-xs);font-weight:700;color:var(--agy-text-2)}
.agy-quota-group{display:flex;flex-direction:column;gap:var(--agy-space-1);padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-quota-group-name{font-weight:600;color:var(--agy-text-1)}
.agy-quota-bucket{display:flex;flex-direction:column;gap:4px;min-width:0}
.agy-quota-bucket-head{display:flex;align-items:baseline;justify-content:space-between;gap:var(--agy-space-2);flex-wrap:wrap;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-quota-bucket-name{min-width:0;overflow-wrap:anywhere}
.agy-quota-bucket-pct{font-family:var(--agy-mono);font-variant-numeric:tabular-nums;color:var(--agy-text-2);white-space:nowrap}
.agy-quota-desc,.agy-quota-reset{font-size:var(--agy-fs-2xs);line-height:16px;color:var(--agy-text-3);overflow-wrap:anywhere}
.agy-quota-low{color:var(--agy-warning-fg)}
.agy-quota-card .agy-usage-bar[data-tone="ok"] .agy-usage-bar-fill{background:var(--agy-success-fg)}
.agy-quota-card .agy-usage-bar[data-tone="danger"] .agy-usage-bar-fill{background:var(--agy-danger-fg)}
.agy-conversations-summary{gap:2px;font-size:var(--agy-fs-xs);color:var(--agy-text-2)}
.agy-conversation-list{display:flex;flex-direction:column;gap:var(--agy-space-1);min-width:0}
.agy-conversation-row{display:flex;align-items:baseline;gap:var(--agy-space-2);flex-wrap:wrap;padding:var(--agy-space-1) var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1);font-size:var(--agy-fs-2xs);line-height:16px}
.agy-conversation-id{font-family:var(--agy-mono);color:var(--agy-text-2)}
.agy-conversation-meta{color:var(--agy-text-3);font-variant-numeric:tabular-nums}
.agy-conversation-title{color:var(--agy-text-2);min-width:0}
.agy-conversations-result{color:var(--agy-success-fg)}
.agy-quality-trend{display:flex;flex-direction:column;gap:var(--agy-space-2);margin-top:var(--agy-space-3);padding-top:var(--agy-space-3);border-top:1px solid var(--agy-border-2);min-width:0}
.agy-trend-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:var(--agy-space-2)}
.agy-trend-metric{display:flex;flex-direction:column;gap:2px;min-width:0;padding:var(--agy-space-2);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-trend-metric-label{font-size:var(--agy-fs-2xs);color:var(--agy-text-3)}
.agy-trend-metric-value{font-family:var(--agy-mono);font-size:var(--agy-fs-xs);font-variant-numeric:tabular-nums;color:var(--agy-text-1);overflow-wrap:anywhere}
.agy-trend-bars{display:flex;align-items:flex-end;gap:2px;height:40px;padding:var(--agy-space-1);border:1px solid var(--agy-border-2);border-radius:var(--agy-radius-xs);background:var(--agy-bg-1)}
.agy-trend-bar{flex:1 1 4px;min-width:2px;max-width:12px;border-radius:var(--agy-radius-xs) var(--agy-radius-xs) 0 0;background:var(--agy-brand-bright)}
`

    export { GLOBAL_STYLE }
