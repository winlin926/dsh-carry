/** Computer-side panel: two tabs over a bento grid, reflowed rather than shrunk on touch screens. */
export const CSS = `
/* Theme: read the Host aliases with light fallbacks; the dialog carries the same variables so nothing shows the page through it. */
.dsrc,.dsrc-dialog{--rc-ink:var(--dsw-alias-label-primary,#282b3a);--rc-muted:var(--dsw-alias-label-secondary,#6c7080);--rc-line:var(--dsw-alias-border-l2,#dfe2ea);--rc-paper:var(--dsw-alias-background-primary,#fff);--rc-hairline:color-mix(in srgb,var(--rc-line) 55%,transparent);--rc-fill:color-mix(in srgb,var(--rc-ink) 5%,transparent);--rc-accent:#D97757;--rc-accent-ink:#fff;--rc-indigo:#4c5cc5;--rc-teal:#157d75;--rc-violet:#7050c8;--rc-warm:#a75d19;--rc-slate:#5d6b7a;--rc-danger:var(--dsw-alias-color-error,#B34337);--rc-success:var(--dsw-alias-color-success,#177654);--rc-warning:var(--rc-warm);--rc-indigo-soft:color-mix(in srgb,var(--rc-indigo) 8%,var(--rc-paper));--rc-teal-soft:color-mix(in srgb,var(--rc-teal) 6%,var(--rc-paper));--rc-violet-soft:color-mix(in srgb,var(--rc-violet) 8%,var(--rc-paper));--rc-warm-soft:color-mix(in srgb,var(--rc-warm) 7%,var(--rc-paper))}
.dsrc{container-type:inline-size;color:var(--rc-ink);font-family:inherit;font-size:13px;line-height:1.55;width:100%;min-width:0;max-width:960px;margin:0 auto}
.dsrc *{box-sizing:border-box}
.dsrc h2,.dsrc h3,.dsrc p{margin:0}
.dsrc h2{font-size:20px;line-height:1.4;font-weight:650;letter-spacing:-.015em}
.dsrc h3{font-size:14px;line-height:1.5;font-weight:650}
.dsrc button,.dsrc input,.dsrc select,.dsrc textarea{font:inherit;color:inherit}
.dsrc button{cursor:pointer}
.dsrc button:disabled{cursor:not-allowed;opacity:.45}
.dsrc button:focus-visible,.dsrc input:focus-visible,.dsrc textarea:focus-visible,.dsrc summary:focus-visible,.dsrc a:focus-visible{outline:2px solid var(--rc-accent);outline-offset:3px}
.dsrc-head{display:flex;justify-content:space-between;align-items:center;gap:16px;min-width:0;margin-bottom:4px}
.dsrc-dialog .dsrc-head{padding-right:42px}
.dsrc-sub{font-size:12px;color:var(--rc-muted);margin-top:3px!important}
.dsrc-badge{display:inline-flex;align-items:center;gap:7px;flex:none;border:1px solid var(--rc-line);border-radius:999px;background:var(--rc-fill);padding:3px 10px;color:var(--rc-muted);font-size:12px;line-height:20px;white-space:nowrap}
.dsrc-dot{width:6px;height:6px;flex:none;background:currentColor;border-radius:50%}
.dsrc-badge[data-state=ready]{border-color:color-mix(in srgb,var(--rc-teal) 28%,transparent);background:color-mix(in srgb,var(--rc-teal) 9%,transparent);color:var(--rc-teal)}
.dsrc-badge[data-state=busy]{border-color:color-mix(in srgb,var(--rc-indigo) 26%,transparent);background:var(--rc-indigo-soft);color:var(--rc-indigo)}
.dsrc-badge[data-state=busy] .dsrc-dot{animation:dsrc-pulse 1.4s ease-in-out infinite}
.dsrc-badge[data-state=blocked]{border-color:color-mix(in srgb,var(--rc-warm) 30%,transparent);background:var(--rc-warm-soft);color:var(--rc-warm)}
.dsrc-badge[data-state=error]{border-color:color-mix(in srgb,var(--rc-danger) 30%,transparent);background:color-mix(in srgb,var(--rc-danger) 8%,transparent);color:var(--rc-danger)}
.dsrc-surface{display:block;min-width:0;border:1px solid var(--rc-line);border-radius:13px;padding:15px;background:var(--rc-paper)}

/* header tabs: a compact segmented control that hugs the header, computer only */
.dsrc-tabs{display:inline-flex;align-items:center;gap:2px;max-width:100%;margin-top:10px;padding:3px;border:1px solid var(--rc-line);border-radius:10px;background:var(--rc-fill)}
.dsrc-tab{appearance:none;position:relative;display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;color:var(--rc-muted);padding:5px 12px;font-size:12.5px;font-weight:500;border-radius:7px;transition:color .14s,background .14s,box-shadow .14s}
.dsrc-tab:hover{color:var(--rc-ink)}
.dsrc-tab[aria-selected=true]{color:var(--rc-ink);font-weight:650;background:var(--rc-paper);box-shadow:0 1px 3px rgba(32,43,74,.12)}
.dsrc-tab-pill{font-size:10px;line-height:16px;padding:0 6px;border-radius:999px;background:var(--rc-fill);color:var(--rc-muted);font-weight:500}
.dsrc-tab-pill[data-tone=ok]{background:var(--rc-teal-soft);color:var(--rc-teal)}
.dsrc-tab-pill[data-tone=warn]{background:var(--rc-warm-soft);color:var(--rc-warm)}

.dsrc-card-head{display:flex;align-items:center;gap:9px;min-width:0}
.dsrc-card-head h3{flex:0 1 auto;min-width:0}
.dsrc-card-head .dsrc-tag,.dsrc-card-head .dsrc-count{flex:none}
.dsrc-spacer{flex:1;min-width:0}
.dsrc-card-icon{display:grid;place-items:center;width:27px;height:27px;flex:none;border-radius:8px;background:color-mix(in srgb,var(--tone) 11%,transparent);color:var(--tone)}
.dsrc-card-icon[data-tone=indigo]{--tone:var(--rc-indigo)}
.dsrc-card-icon[data-tone=teal]{--tone:var(--rc-teal)}
.dsrc-card-icon[data-tone=violet]{--tone:var(--rc-violet)}
.dsrc-card-icon[data-tone=warm]{--tone:var(--rc-warm)}
.dsrc-card-icon[data-tone=slate]{--tone:var(--rc-slate)}
.dsrc-card-icon svg{width:15px;height:15px}
.dsrc-empty-icon{width:34px;height:34px;border-radius:10px;background:var(--rc-fill);color:var(--rc-muted);display:grid;place-items:center;opacity:.75}
.dsrc-empty-icon svg{width:17px;height:17px}

.dsrc-count{display:inline-grid;place-items:center;min-width:20px;height:20px;padding:0 5px;border-radius:6px;background:var(--rc-violet-soft);color:var(--rc-violet);font-size:11px;font-variant-numeric:tabular-nums}
.dsrc-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-width:0}
.dsrc-muted{color:var(--rc-muted);font-size:12px;overflow-wrap:anywhere}
.dsrc-note{color:var(--rc-muted);font-size:12px;line-height:1.6;margin-top:7px!important;overflow-wrap:anywhere}
/* explainers that used to sit on the card, now a hover/focus bubble beside the label */
.dsrc-tip{position:relative;display:inline-flex;flex:none;align-items:center;vertical-align:middle}
.dsrc-tip .dsrc-tip-btn{width:20px;height:20px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--rc-muted);display:inline-flex;align-items:center;justify-content:center;flex:none;line-height:0;transition:color .14s,background-color .14s}
.dsrc-tip .dsrc-tip-btn>svg{display:block;width:14px;height:14px}
.dsrc-tip .dsrc-tip-btn:hover,.dsrc-tip .dsrc-tip-btn:focus-visible,.dsrc-tip.is-open .dsrc-tip-btn{color:var(--rc-ink);background:var(--rc-fill)}
.dsrc-tip-bubble{position:absolute;left:-6px;bottom:calc(100% + 8px);z-index:6;width:max-content;max-width:min(240px,60vw);padding:7px 10px;border:1px solid var(--rc-line);border-radius:9px;background:var(--rc-paper);color:var(--rc-ink);box-shadow:0 10px 26px rgba(20,26,44,.18);font-size:12px;font-weight:400;line-height:1.55;text-align:left;white-space:normal;overflow-wrap:anywhere;opacity:0;visibility:hidden;transform:translateY(2px);transition:opacity .14s,transform .14s,visibility .14s;pointer-events:none}
.dsrc-tip-bubble:after{content:"";position:absolute;left:12.5px;top:100%;width:7px;height:7px;margin:-4px 0 0 -3.5px;background:var(--rc-paper);border-right:1px solid var(--rc-line);border-bottom:1px solid var(--rc-line);transform:rotate(45deg)}
.dsrc-tip:hover .dsrc-tip-bubble,.dsrc-tip:focus-within .dsrc-tip-bubble,.dsrc-tip.is-open .dsrc-tip-bubble{opacity:1;visibility:visible;transform:translateY(0)}
.dsrc-field-head{display:flex;align-items:center;gap:6px;min-width:0}
.dsrc-field-head>label{color:var(--rc-muted);font-size:12px;font-weight:600;line-height:20px}
.dsrc-field-label{display:block;color:var(--rc-muted);font-size:12px;font-weight:600;line-height:20px}
.dsrc-empty{padding:12px 0 0;color:var(--rc-muted)}
.dsrc-error{color:var(--rc-danger);background:color-mix(in srgb,var(--rc-danger) 8%,transparent);border-radius:8px;padding:7px 10px;margin-top:8px;overflow-wrap:anywhere}
.dsrc-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px;min-width:0}
.dsrc-row>.dsrc-actions{flex-shrink:0}
.dsrc-button{display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:5px 12px;border:1px solid var(--rc-line);border-radius:8px;background:transparent;font-size:13px;line-height:20px;white-space:nowrap;transition:background .14s,border-color .14s,box-shadow .14s}
.dsrc-button:hover:not(:disabled){background:var(--rc-fill);border-color:color-mix(in srgb,var(--rc-ink) 25%,var(--rc-line))}
/* The phone entry is a link to the gateway, styled as the panel's own button. */
.dsrc a.dsrc-button{text-decoration:none;color:inherit}
.dsrc-primary{background:var(--rc-accent);border-color:var(--rc-accent);color:var(--rc-accent-ink)!important;font-weight:650;box-shadow:0 2px 5px color-mix(in srgb,var(--rc-accent) 20%,transparent)}
.dsrc-primary:hover:not(:disabled){background:var(--rc-accent);border-color:var(--rc-accent);filter:brightness(.94)}
.dsrc-danger{border-color:transparent;color:var(--rc-danger)!important;padding-right:8px;padding-left:8px}
.dsrc-danger:hover:not(:disabled){background:color-mix(in srgb,var(--rc-danger) 9%,transparent);border-color:transparent}
.dsrc-ghost{border-color:transparent;color:var(--rc-muted)!important;padding-right:8px;padding-left:8px}
.dsrc-ghost:hover:not(:disabled){border-color:transparent;color:var(--rc-ink)!important}
.dsrc .dsrc-stop{border-color:color-mix(in srgb,var(--rc-warm) 35%,var(--rc-line));color:var(--rc-warm);background:color-mix(in srgb,var(--rc-warm) 4%,transparent)}
.dsrc-stop:hover:not(:disabled){background:color-mix(in srgb,var(--rc-warm) 9%,transparent);border-color:var(--rc-warm)}
/* Quiet text-size actions: refresh, copy, rename */
.dsrc-mini-btn,.dsrc-ghost-sm,.dsrc-link-btn{border:0;background:transparent;color:var(--rc-muted);font-size:12px;transition:background .14s,color .14s}
.dsrc-mini-btn{padding:2px 6px;border-radius:6px;white-space:nowrap}
.dsrc-mini-btn:hover:not(:disabled),.dsrc-ghost-sm:hover:not(:disabled){background:var(--rc-fill);color:var(--rc-ink)}
.dsrc-ghost-sm{padding:4px 8px;border-radius:7px;white-space:nowrap}
.dsrc-link-btn{color:var(--rc-accent);font-weight:600;padding:2px 4px}
.dsrc-link-btn:hover{text-decoration:underline}
.dsrc-tag{flex:none;font-size:10px;font-weight:500;line-height:18px;padding:0 7px;border-radius:999px;background:var(--rc-fill);color:var(--rc-muted)}
.dsrc-tag-teal,.dsrc-tag[data-way=public]{background:var(--rc-teal-soft);color:var(--rc-teal)}
.dsrc-tag[data-way=lan]{background:var(--rc-indigo-soft);color:var(--rc-indigo)}
.dsrc-online{background:color-mix(in srgb,var(--rc-teal) 11%,transparent);color:var(--rc-teal)}
.dsrc-pending{background:color-mix(in srgb,var(--rc-warm) 12%,transparent);color:var(--rc-warm)}
.dsrc-tag[data-tone=ok]{background:color-mix(in srgb,var(--rc-success) 12%,transparent);color:var(--rc-success)}
.dsrc-tag[data-tone=warn]{background:color-mix(in srgb,var(--rc-warm) 12%,transparent);color:var(--rc-warm)}
.dsrc-tag[data-tone=danger]{background:color-mix(in srgb,var(--rc-danger) 12%,transparent);color:var(--rc-danger)}
.dsrc-action-with-feedback{display:flex;align-items:center;min-width:0}
.dsrc-action-feedback{color:var(--rc-teal);font-size:11px;white-space:nowrap}
.dsrc-action-feedback:not(:empty){margin-inline-start:6px}
.dsrc-inline-notice{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px;margin-top:12px;border:1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));border-radius:9px;background:var(--rc-indigo-soft);font-size:12px;line-height:1.55}
.dsrc-inline-notice[data-tone=warn]{border-color:color-mix(in srgb,var(--rc-warm) 25%,var(--rc-line));background:var(--rc-warm-soft)}
.dsrc-inline-notice[data-tone=danger]{border-color:color-mix(in srgb,var(--rc-danger) 25%,var(--rc-line));background:color-mix(in srgb,var(--rc-danger) 7%,var(--rc-paper))}
.dsrc-notice-copy{min-width:0;overflow-wrap:anywhere}
.dsrc-notice-action{flex:none;min-height:28px;padding:2px 8px;color:var(--rc-warm);border-color:color-mix(in srgb,var(--rc-warm) 28%,var(--rc-line));background:var(--rc-paper)}
.dsrc-pane-message{font-size:12px}
.dsrc-pane-message .dsrc-inline-notice{display:block}
.dsrc-panel-message{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:12px;padding:9px 11px;border:1px solid color-mix(in srgb,var(--rc-indigo) 18%,var(--rc-line));border-radius:9px;background:var(--rc-indigo-soft);color:var(--rc-muted);font-size:12px;overflow-wrap:anywhere}
.dsrc-panel-message[data-tone=warn]{border-color:color-mix(in srgb,var(--rc-warm) 24%,var(--rc-line));background:var(--rc-warm-soft);color:var(--rc-warm)}
.dsrc-panel-message[data-tone=danger]{border-color:color-mix(in srgb,var(--rc-danger) 24%,var(--rc-line));background:color-mix(in srgb,var(--rc-danger) 7%,var(--rc-paper));color:var(--rc-danger)}
.dsrc-copy-fallback{width:100%;min-height:64px;resize:vertical;border:1px solid var(--rc-line);border-radius:7px;background:var(--rc-paper);padding:8px;font:12px/1.5 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.dsrc-loading{display:flex;align-items:center;justify-content:center;gap:14px;min-height:200px}
.dsrc-loading .dsrc-note{margin-top:3px!important}
.dsrc-loading-mark{width:24px;height:24px;flex:none;border:2px solid var(--rc-indigo-soft);border-top-color:var(--rc-indigo);border-radius:50%;animation:dsrc-spin .9s linear infinite}

/* connect tab: hero card with the pairing code */
/* the four connect blocks share one panel, split by hairlines instead of four borders */
.dsrc-panel{display:grid;grid-template-columns:minmax(0,1.48fr) minmax(0,1fr);align-items:stretch;margin-top:12px;border:1px solid var(--rc-line);border-radius:16px;background:var(--rc-paper)}
.dsrc-panel>*{min-width:0}
.dsrc-panel>.dsrc-hero-card,.dsrc-panel>.dsrc-bento-card,.dsrc-panel>.dsrc-surface,.dsrc-panel>.dsrc-device-stack{padding:16px 18px;border:0;border-radius:0;background:transparent;box-shadow:none}
.dsrc-panel>.dsrc-device-stack>.dsrc-device-card{border:0;border-radius:0;background:transparent;box-shadow:none;padding:0}
.dsrc-panel>*:nth-child(2n){border-left:1px solid var(--rc-hairline)}
.dsrc-panel>*:nth-child(n+3){border-top:1px solid var(--rc-hairline)}
.dsrc-hero-card{padding:18px 20px;border-radius:16px;border:1px solid color-mix(in srgb,var(--rc-indigo) 16%,var(--rc-line));background:linear-gradient(145deg,color-mix(in srgb,var(--rc-indigo) 5%,var(--rc-paper)),var(--rc-paper) 55%,color-mix(in srgb,var(--rc-teal) 4%,var(--rc-paper)) 100%);box-shadow:0 4px 20px rgba(24,32,56,.04);display:flex;flex-direction:column;justify-content:center;min-width:0}
.dsrc-hero-grid{display:grid;grid-template-columns:148px minmax(0,1fr);gap:20px;align-items:center}
.dsrc-hero-qr-col{display:flex;flex-direction:column;align-items:center;gap:8px}
.dsrc-hero-qr-box{width:148px;height:148px;flex:none;border-radius:13px;background:#fff;border:1px solid rgba(25,30,45,.09);box-shadow:0 6px 18px rgba(25,30,45,.06);display:grid;place-items:center;padding:8px;overflow:hidden}
.dsrc-hero-qr-box img{width:100%;height:100%;display:block}
.dsrc-placeholder{width:100%;height:100%;display:grid;place-items:center;text-align:center;padding:4px;font-size:11px;line-height:1.5;color:var(--rc-muted);background:repeating-linear-gradient(135deg,color-mix(in srgb,var(--rc-ink) 4%,var(--rc-paper)) 0 7px,color-mix(in srgb,var(--rc-ink) 2%,var(--rc-paper)) 7px 14px)}
.dsrc-hero-qr-foot{display:flex;flex-direction:column;align-items:center;gap:2px;width:100%;font-size:11.5px;color:var(--rc-muted);text-align:center}
.dsrc-hero-qr-foot>[aria-hidden=true]{opacity:.4}
.dsrc-hero-main{display:flex;flex-direction:column;gap:16px;min-width:0}
.dsrc-hero-main .dsrc-inline-notice{margin-top:0}
.dsrc-hero-top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsrc-hero-status{display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-width:0}
.dsrc-hero-status strong{font-size:17px;font-weight:650;letter-spacing:-.015em}
.dsrc-url-bar{display:flex;align-items:center;gap:8px;padding:6px 6px 6px 12px;border:1px solid var(--rc-line);border-radius:11px;background:color-mix(in srgb,var(--rc-paper) 82%,var(--rc-fill));min-width:0}
.dsrc-url-bar code{flex:1;min-width:0;font:12px/20px ui-monospace,Consolas,monospace;color:var(--rc-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsrc-url-bar code.dsrc-url-placeholder{font-family:inherit;white-space:normal}
.dsrc-url-bar .dsrc-button{min-height:30px;padding:3px 12px;font-size:12px;border-radius:8px;background:var(--rc-paper)}
.dsrc-hero-controls{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding-top:2px}
.dsrc-switch-label{position:relative;display:inline-flex;align-items:center;gap:9px;cursor:pointer;font-size:12.5px;color:var(--rc-muted);user-select:none}
.dsrc-switch{position:relative;width:34px;height:20px;border-radius:999px;background:color-mix(in srgb,var(--rc-ink) 18%,transparent);transition:background .16s;flex:none}
.dsrc-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2);transition:transform .16s}
.dsrc-switch-label input{position:absolute;opacity:0;pointer-events:none}
.dsrc-switch-label input:checked+.dsrc-switch{background:var(--rc-accent)}
.dsrc-switch-label input:checked+.dsrc-switch::after{transform:translateX(14px)}
.dsrc-switch-label input:disabled+.dsrc-switch{opacity:.45}
.dsrc-switch-label input:focus-visible+.dsrc-switch{outline:2px solid var(--rc-accent);outline-offset:2px}
.dsrc-nic-panel{display:flex;flex-wrap:wrap;gap:6px;padding-top:10px;border-top:1px dashed var(--rc-line)}
.dsrc-nic-chip{border:1px solid var(--rc-line);background:var(--rc-paper);color:var(--rc-muted);border-radius:8px;padding:4px 10px;font:11.5px/18px ui-monospace,Consolas,monospace;transition:border-color .14s,color .14s}
.dsrc-nic-chip:hover:not(:disabled){border-color:var(--rc-accent);color:var(--rc-ink)}

/* connect tab: pairing requests above the authorized devices */
.dsrc-device-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
.dsrc-device-stack>.dsrc-device-card{flex:1}
.dsrc-requests{border-color:color-mix(in srgb,var(--rc-warm) 38%,var(--rc-line));background:linear-gradient(140deg,var(--rc-warm-soft),var(--rc-paper) 72%)}
.dsrc-device{padding:11px 0;border-top:1px solid var(--rc-line)}
.dsrc-requests>.dsrc-device{margin-top:10px}
.dsrc-device-main{flex:1;min-width:0}
.dsrc-device-name{font-weight:600;display:flex;align-items:center;gap:6px;flex-wrap:wrap;overflow-wrap:anywhere}
.dsrc-rename{height:32px;width:220px;max-width:100%;border:1px solid var(--rc-accent);border-radius:8px;background:var(--rc-paper);padding:0 8px;font-weight:600}
.dsrc-device-card{display:flex;flex-direction:column;padding:16px 20px;border-radius:14px}
.dsrc-device-list{max-height:204px;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--rc-ink) 18%,transparent) transparent}
.dsrc-device-list::-webkit-scrollbar{width:6px;height:6px}
.dsrc-device-list::-webkit-scrollbar-track{background:transparent}
.dsrc-device-list::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--rc-ink) 16%,transparent);border-radius:999px}
.dsrc-device-list::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--rc-ink) 30%,transparent)}
.dsrc-device-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:11px 0;border-top:1px solid var(--rc-line)}
.dsrc-device-list>.dsrc-device-row:first-child{margin-top:10px}
.dsrc-device-list>.dsrc-device-row:last-child{padding-bottom:0}
.dsrc-device-left{display:flex;align-items:center;gap:11px;min-width:0;flex:1}
.dsrc-avatar-mini{width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-size:12px;font-weight:650;background:color-mix(in srgb,var(--tone) 13%,transparent);color:var(--tone);flex:none}
.dsrc-avatar-mini[data-tone=indigo]{--tone:var(--rc-indigo)}
.dsrc-avatar-mini[data-tone=teal]{--tone:var(--rc-teal)}
.dsrc-avatar-mini[data-tone=violet]{--tone:var(--rc-violet)}
.dsrc-avatar-mini[data-tone=warm]{--tone:var(--rc-warm)}
.dsrc-device-info{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.dsrc-device-info strong{font-size:13px;font-weight:600;overflow-wrap:anywhere}
.dsrc-device-time{flex-basis:100%;font-size:11.5px;color:var(--rc-muted)}
.dsrc-device-ops{display:inline-flex;align-items:center;gap:4px;flex:none}
.dsrc-device-card>.dsrc-inline-notice{margin-top:12px}
.dsrc-empty-centered{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;min-height:112px;color:var(--rc-muted);font-size:12.5px;text-align:center}
.dsrc-empty-centered .dsrc-note{margin-top:0!important}

/* connect tab: bento row with the public summary and this host */
.dsrc-stack{display:flex;flex-direction:column;gap:12px;margin-top:12px}
.dsrc-stack>*{margin-top:0}
.dsrc-bento-card{display:flex;flex-direction:column;gap:12px;padding:16px 20px;border-radius:14px}
.dsrc-bento-head{display:flex;align-items:center;justify-content:space-between;gap:8px 10px;flex-wrap:wrap}
.dsrc-kv-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:0}
.dsrc-kv-box{padding:9px 11px;border-radius:10px;background:var(--rc-fill);display:flex;flex-direction:column;gap:2px;min-width:0}
.dsrc-kv-label{font-size:11px;color:var(--rc-muted)}
.dsrc-kv-val{margin:0;font-size:12.5px;font-weight:600;color:var(--rc-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsrc-kv-val[data-tone=neutral]{color:var(--rc-muted)}
.dsrc-kv-val[data-tone=ok]{color:var(--rc-success)}
.dsrc-kv-val[data-tone=warn]{color:var(--rc-warning)}
.dsrc-kv-val[data-tone=danger]{color:var(--rc-danger)}
.dsrc-host-rows{display:flex;flex-direction:column;gap:9px}
.dsrc-host-row{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:12px;min-width:0}
.dsrc-host-row .dsrc-kv-label{flex:none}
.dsrc-host-val{display:inline-flex;align-items:center;gap:6px;min-width:0;flex-wrap:nowrap;color:var(--rc-ink);font-weight:500}
.dsrc-host-val .dsrc-action-with-feedback{flex:none}
.dsrc-host-val code{min-width:0;font:11.5px/18px ui-monospace,Consolas,monospace;color:var(--rc-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsrc-update-status{margin:0;font-size:12px;color:var(--rc-muted);overflow-wrap:anywhere}
.dsrc-update-status[data-tone=ok]{color:var(--rc-success);font-weight:600}
.dsrc-update-status[data-tone=warn]{color:var(--rc-warm);font-weight:600}
.dsrc-update-status[data-tone=danger]{color:var(--rc-danger);font-weight:600}

/* public tab: access method, route preference, then the domain or relay view */
.dsrc-public-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:12px 15px;border:1px solid var(--rc-line);border-radius:13px;background:var(--rc-paper)}
.dsrc-toolbar-field{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0}
.dsrc-mode-switch{display:inline-flex;gap:2px;margin:0;padding:3px;min-inline-size:0;border:0;border-radius:9px;background:var(--rc-fill)}
.dsrc-mode-switch button{border:0;background:transparent;color:var(--rc-muted);border-radius:7px;padding:5px 12px;font-size:12px;min-height:30px;white-space:nowrap}
.dsrc-mode-switch button[aria-pressed=true]{background:var(--rc-paper);color:var(--rc-ink);font-weight:650;box-shadow:0 1px 3px rgba(32,43,74,.12)}
.dsrc-check{display:flex;align-items:center;gap:9px;cursor:pointer}
.dsrc-check input{width:16px;height:16px;flex:none;margin:0;accent-color:var(--rc-accent)}
/* public tab: the two domain/commands cards share one panel, same hairline language */
.dsrc-grid-2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:stretch;border:1px solid var(--rc-line);border-radius:16px;background:var(--rc-paper)}
.dsrc-grid-2>.dsrc-surface{padding:16px 18px;border:0;border-radius:0;background:transparent;box-shadow:none}
.dsrc-grid-2>*+*{border-left:1px solid var(--rc-hairline)}
.dsrc-public-card{display:grid;gap:10px;align-content:start}
.dsrc-public-relay{display:grid;gap:12px}
.dsrc-nodes{display:block;min-width:0;border:1px solid var(--rc-line);border-radius:13px;padding:15px;background:var(--rc-paper)}
.dsrc-nodes>.dsrc-card-head{margin-bottom:2px}
.dsrc-service-state{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-top:9px;min-width:0;font-size:12px;color:var(--rc-muted)}
.dsrc-service-dot{width:7px;height:7px;flex:none;border-radius:50%;background:var(--rc-slate)}
.dsrc-service-state[data-tone=ok] .dsrc-service-dot{background:var(--rc-success)}
.dsrc-service-state[data-tone=warn] .dsrc-service-dot{background:var(--rc-warning)}
.dsrc-service-state[data-tone=danger] .dsrc-service-dot{background:var(--rc-danger)}
.dsrc-service-state strong{font-weight:650;color:var(--rc-ink)}
.dsrc-service-state[data-tone=ok] strong{color:var(--rc-success)}
.dsrc-service-state[data-tone=warn] strong{color:var(--rc-warning)}
.dsrc-service-state[data-tone=danger] strong{color:var(--rc-danger)}
.dsrc-service-reason{flex:1 1 100%;min-width:0;color:var(--rc-danger);overflow-wrap:anywhere}
.dsrc-service-origin{flex:1 1 100%;min-width:0;font:11px/18px ui-monospace,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.dsrc-node-list{display:flex;flex-direction:column;min-width:0;list-style:none;margin:6px 0 0;padding:0}
.dsrc-node{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:6px 12px;min-width:0;padding:10px 0;border-top:1px solid var(--rc-line)}
.dsrc-node-main{flex:1 1 200px;min-width:0}
.dsrc-node-title{display:flex;align-items:center;flex-wrap:wrap;gap:5px 6px;min-width:0}
.dsrc-node-name{font-weight:600;min-width:0;overflow-wrap:anywhere;word-break:break-word}
.dsrc-node-url{display:block;margin-top:3px;color:var(--rc-muted);font:11px/18px ui-monospace,Consolas,monospace;overflow-wrap:anywhere;word-break:break-all}
.dsrc-node-meta{display:flex;flex-wrap:wrap;gap:2px 12px;margin-top:4px;font-size:11px;color:var(--rc-muted);min-width:0}
.dsrc-node-meta>span{min-width:0;overflow-wrap:anywhere;word-break:break-word}
.dsrc-node-check{font-weight:600}
.dsrc-node-check[data-tone=ok]{color:var(--rc-success)}
.dsrc-node-check[data-tone=warn]{color:var(--rc-warning)}
.dsrc-node-check[data-tone=danger]{color:var(--rc-danger)}
.dsrc-node-fingerprint{font:11px/18px ui-monospace,Consolas,monospace;letter-spacing:.02em}
.dsrc-node-kind[data-kind=gateway]{background:var(--rc-indigo-soft);color:var(--rc-indigo)}
.dsrc-node-kind[data-kind=service]{background:var(--rc-violet-soft);color:var(--rc-violet)}
.dsrc-node-kind[data-kind=unknown]{background:var(--rc-warm-soft);color:var(--rc-warm)}
.dsrc-node-error{margin-top:6px;color:var(--rc-danger);font-size:11px;overflow-wrap:anywhere}
.dsrc-node>.dsrc-actions{margin-left:auto}
.dsrc-node-add{margin-top:10px;padding-top:11px;border-top:1px solid var(--rc-line);min-width:0}
.dsrc-node-add .dsrc-input{margin-top:5px}
.dsrc-node-protocol[data-protocol=v2]{background:var(--rc-teal-soft);color:var(--rc-teal)}
.dsrc-node-protocol[data-protocol=v1]{background:var(--rc-fill);color:var(--rc-muted)}
.dsrc-node-protocol[data-protocol=unknown]{background:var(--rc-warm-soft);color:var(--rc-warm)}
.dsrc-node-identity{margin-top:8px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--rc-danger) 28%,var(--rc-line));border-radius:10px;background:color-mix(in srgb,var(--rc-danger) 5%,var(--rc-paper));min-width:0}
.dsrc-node-identity .dsrc-node-error{margin-top:0}
.dsrc-node-identity .dsrc-node-fingerprints{margin-top:4px;color:var(--rc-muted);font:11px/18px ui-monospace,Consolas,monospace;overflow-wrap:anywhere;word-break:break-word}
.dsrc-node-identity .dsrc-button{margin-top:8px}
.dsrc-node-trust{color:var(--rc-muted)}

.dsrc-cmd-list{display:flex;flex-direction:column;gap:8px;padding-top:8px}
.dsrc-cmd-item{display:flex;flex-direction:column;gap:4px;min-width:0}
.dsrc-cmd-row{display:flex;align-items:center;gap:8px;min-width:0}
.dsrc-cmd-code{flex:1;min-width:0;padding:5px 8px;border-radius:7px;background:var(--rc-fill);color:var(--rc-ink);font:11px/18px ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.dsrc-cmd-row .dsrc-button{flex:none;min-height:28px;padding:3px 9px;font-size:12px}
.dsrc-field{min-width:0;margin-top:10px}
.dsrc-domain-field{margin-top:0}
.dsrc-field>label{display:block;color:var(--rc-muted);font-size:12px;font-weight:600;line-height:20px}
.dsrc-input{display:flex;align-items:center;gap:8px;min-width:0;margin-top:6px}
.dsrc-input input{flex:1;min-width:0;width:100%;height:34px;border:1px solid var(--rc-line);border-radius:8px;background:var(--rc-paper);padding:0 10px}
.dsrc-input input[aria-invalid=true]{border-color:var(--rc-danger);background:color-mix(in srgb,var(--rc-danger) 4%,var(--rc-paper))}
.dsrc-input .dsrc-button{flex:none}
.dsrc-setting-row{display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;min-width:0;margin-top:10px}
.dsrc-status-note{display:inline-flex;align-items:baseline;gap:8px;min-width:0;color:var(--rc-muted);font-size:12px}
.dsrc-status-label{flex:none;font-weight:600}
.dsrc-status-value{min-width:0;overflow-wrap:anywhere}
.dsrc-status-note[data-tone=ok] .dsrc-status-value{color:var(--rc-success)}
.dsrc-status-note[data-tone=danger] .dsrc-status-value{color:var(--rc-danger)}
.dsrc-status-note[data-tone=warn] .dsrc-status-value{color:var(--rc-warning)}
.dsrc summary{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;min-height:28px;cursor:pointer;list-style:none;font-weight:600}
.dsrc summary::-webkit-details-marker{display:none}
.dsrc summary::after{content:'';flex:none;width:7px;height:7px;margin:0 5px 4px 0;border-right:1.5px solid var(--rc-muted);border-bottom:1.5px solid var(--rc-muted);transform:rotate(45deg);transition:transform .15s}
.dsrc details[open]>summary::after{transform:rotate(225deg);margin-bottom:-5px;margin-top:4px}
.dsrc-networks{margin-top:10px}
.dsrc-networks summary{min-height:26px;font-size:12px;font-weight:600;color:var(--rc-ink)}
.dsrc-networks .dsrc-summary-value{min-width:0}
.dsrc-certificate{padding-top:8px;border-top:1px solid var(--rc-hairline)}
.dsrc-certificate>.dsrc-setting-row{margin-top:0}
.dsrc-cert-summary{flex-wrap:nowrap}
.dsrc-cert-summary>span:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsrc-proxy-field{margin-top:10px}
.dsrc-browser-entry{padding-top:14px;border-top:1px solid var(--rc-line)}

/* public tab bottom: collapsed advanced network settings */
.dsrc-preferences{padding:0 15px}
.dsrc-preferences>summary{min-height:52px}
.dsrc-settings-title{display:flex;align-items:center;gap:9px;flex:none}
.dsrc-summary-value{margin-left:auto;flex:0 1 auto;min-width:min(100%,14em);color:var(--rc-muted);font-size:11px;font-weight:400;text-align:right;overflow-wrap:anywhere}
.dsrc-needs-attention{color:var(--rc-warm);font-weight:600}
.dsrc-preferences-body{display:flex;flex-direction:column;gap:14px;padding:13px 0 14px;border-top:1px solid var(--rc-line)}
.dsrc-setting-group{min-width:0}
.dsrc-setting-group+.dsrc-setting-group{padding-top:14px;border-top:1px solid var(--rc-line)}
.dsrc-setting-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.dsrc-setting-kicker{font-size:11px;color:var(--rc-muted)}

/* public tab top: one-click public entry */
.dsrc-quick-card{margin-top:12px;padding:15px 18px;border-radius:14px;border:1px solid color-mix(in srgb,var(--rc-accent) 26%,var(--rc-line));background:linear-gradient(135deg,color-mix(in srgb,var(--rc-accent) 6%,var(--rc-paper)),var(--rc-paper) 62%,color-mix(in srgb,var(--rc-teal) 5%,var(--rc-paper)) 100%);display:flex;flex-direction:column;gap:10px}
.dsrc-stack>.dsrc-quick-card{margin-top:0}
.dsrc-quick-head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dsrc-quick-left{display:flex;align-items:center;gap:10px;min-width:0;flex:1}
.dsrc-quick-title-wrap{display:flex;flex-direction:column;gap:2px;min-width:0}
.dsrc-quick-title-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsrc-quick-sub{font-size:12px;color:var(--rc-muted);overflow-wrap:anywhere}
.dsrc-steps-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;color:var(--rc-muted);padding-top:4px}
.dsrc-step-pill{padding:2px 9px;border-radius:999px;background:var(--rc-fill);font-size:11.5px}
.dsrc-step-pill.active{background:var(--rc-indigo-soft);color:var(--rc-indigo);font-weight:600}
.dsrc-step-pill.done{background:var(--rc-teal-soft);color:var(--rc-teal);font-weight:600}

/* sidebar entry and the dialog it opens */
.dsrc-entry{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:0;color:inherit;background:transparent;border-radius:8px;padding:8px;min-width:36px;min-height:36px;font:inherit;cursor:pointer;position:relative;flex:none}
.dsrc-entry:hover{background:#77736c15}
.dsrc-entry-dot{position:absolute;top:6px;right:6px;width:8px;height:8px;border-radius:50%;background:var(--rc-warm,#D97757);box-shadow:0 0 0 2px var(--dsw-alias-background-primary,#fff)}
.dsrc-entry svg{width:18px;height:18px}
.dsrc-dialog{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2,#e4e0d8);background:var(--rc-paper);color:var(--rc-ink);border-radius:16px;padding:20px 22px 22px;width:min(960px,calc(100vw - 32px));max-height:calc(100dvh - 40px);overflow:auto;font:13px/1.55 var(--dsh-font-family,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif);box-shadow:0 24px 80px #00000040}
.dsrc-dialog::backdrop{background:#20233480;backdrop-filter:blur(3px)}
.dsrc-close{position:sticky;top:0;float:right;z-index:1;width:30px;height:30px;display:grid;place-items:center;border:0;border-radius:8px;background:var(--rc-paper);color:var(--rc-ink);font-size:20px;line-height:1;cursor:pointer;margin:-4px -6px 0 8px;box-shadow:0 0 0 6px var(--rc-paper)}
.dsrc-close:hover{background:#77736c22}
.dsrc-dialog.dsrc-prompt{width:min(400px,calc(100vw - 32px))}
.dsrc-prompt-device{font-size:15px;font-weight:600;margin-top:12px!important}
.dsrc-prompt-actions{justify-content:flex-end;margin-top:18px}
@keyframes dsrc-spin{to{transform:rotate(360deg)}}
@keyframes dsrc-pulse{50%{opacity:.35}}

@container(max-width:720px){
.dsrc-grid-2{grid-template-columns:minmax(0,1fr)}
.dsrc-grid-2>*+*{border-left:0;border-top:1px solid var(--rc-hairline)}
.dsrc-panel{grid-template-columns:minmax(0,1fr)}
.dsrc-panel>*:nth-child(2n){border-left:0}
.dsrc-panel>*+*{border-top:1px solid var(--rc-hairline)}
}
@container(max-width:560px){
.dsrc-hero-grid{grid-template-columns:minmax(0,1fr);gap:18px}
.dsrc-hero-qr-col{align-items:center}
}
@container(max-width:480px){
.dsrc-head{gap:8px;flex-wrap:wrap}
.dsrc-surface{padding:14px}
.dsrc-hero-card{padding:14px}
.dsrc-tabs{gap:0;padding:2px}
.dsrc-panel>*,.dsrc-grid-2>.dsrc-surface{padding:14px 16px}
.dsrc-tab{padding-right:10px;padding-left:10px}
.dsrc-kv-grid{grid-template-columns:minmax(0,1fr)}
.dsrc-device-row,.dsrc-device{flex-wrap:wrap}
.dsrc-device-left,.dsrc-device-main{flex-basis:100%}
.dsrc-device-left{align-items:flex-start}
.dsrc-device-ops,.dsrc-device>.dsrc-actions{justify-content:flex-end;width:100%;margin-left:0}
.dsrc-preferences>summary{align-items:flex-start;gap:8px;padding:12px 0}
.dsrc-settings-title{min-height:26px}
.dsrc-summary-value{line-height:1.5;padding-top:2px}
.dsrc-input{align-items:stretch;flex-wrap:wrap}
.dsrc-input input{flex-basis:100%}
.dsrc-input .dsrc-button{flex:1}
.dsrc-setting-row{align-items:flex-start}
.dsrc-status-note{align-items:flex-start;flex-direction:column;gap:2px}
.dsrc-inline-notice{align-items:flex-start;flex-wrap:wrap}
.dsrc-notice-action{margin-left:auto}
.dsrc-mode-switch{display:flex;width:100%}
.dsrc-mode-switch button{flex:1;min-width:0;padding-right:5px;padding-left:5px;white-space:normal}
.dsrc-node{flex-direction:column;align-items:stretch;gap:8px}
.dsrc-node-main{flex-basis:auto}
.dsrc-node>.dsrc-actions{justify-content:flex-end;width:100%;margin-left:0}
}
@container(max-width:350px){
.dsrc-card-head{flex-wrap:wrap;row-gap:6px}
.dsrc-cmd-row,.dsrc-url-bar{align-items:stretch;flex-direction:column}
.dsrc-cmd-row .dsrc-action-with-feedback,.dsrc-url-bar .dsrc-action-with-feedback{align-self:flex-end}
}
@media(max-width:560px),(pointer:coarse){
.dsrc-dialog{padding:16px}
.dsrc-dialog .dsrc-head{padding-right:52px}
.dsrc-close{width:44px;height:44px;margin:-8px -8px 0 8px;font-size:24px}
.dsrc-entry{min-width:44px;min-height:44px}
.dsrc summary{min-height:44px}
.dsrc-networks summary{min-height:44px}
.dsrc-rename{height:44px;font-size:16px}
.dsrc-device-list{max-height:none;overflow:visible;overscroll-behavior:auto}
.dsrc{font-size:16px}
.dsrc h3{font-size:16px}
.dsrc-tab,.dsrc-button,.dsrc-cmd-row .dsrc-button,.dsrc-switch-label{min-height:44px}
.dsrc-button,.dsrc-tab,.dsrc-input input{font-size:16px}
.dsrc-mini-btn,.dsrc-ghost-sm,.dsrc-nic-chip,.dsrc-link-btn,.dsrc-cmd-row .dsrc-button,.dsrc-notice-action{min-height:44px;font-size:14px}
.dsrc-input input{height:44px}
.dsrc-mode-switch button{min-height:44px;font-size:14px}
.dsrc-muted,.dsrc-note,.dsrc-sub,.dsrc-summary-value,.dsrc-field-label,.dsrc-field>label,.dsrc-status-note,.dsrc-inline-notice,.dsrc-panel-message{font-size:14px}
.dsrc-hero-status strong{font-size:16px}
.dsrc-setting-kicker{font-size:12px}
.dsrc-placeholder{font-size:14px}
.dsrc-node-meta,.dsrc-node-error,.dsrc-service-state{font-size:14px}
}
@media(prefers-reduced-motion:reduce){.dsrc *{transition:none!important;animation:none!important;scroll-behavior:auto!important}}
@media(prefers-color-scheme:dark){
.dsrc,.dsrc-dialog{--rc-ink:var(--dsw-alias-label-primary,#eeedf4);--rc-muted:var(--dsw-alias-label-secondary,#adaeba);--rc-line:var(--dsw-alias-border-l2,#414451);--rc-paper:var(--dsw-alias-background-primary,#292b33);--rc-hairline:color-mix(in srgb,var(--rc-line) 62%,transparent);--rc-indigo:#a8b4ff;--rc-teal:#78cec0;--rc-violet:#b7a5f5;--rc-warm:#e4ae75;--rc-slate:#9aa7b4;--rc-danger:var(--dsw-alias-color-error,#EF9181);--rc-success:var(--dsw-alias-color-success,#83d2a6)}
.dsrc-hero-qr-box{border-color:#4a4e5c}
}
`
