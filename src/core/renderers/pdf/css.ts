import { ensureStyles } from '../../styles'

/**
 * Fillable fields (the layer pdf.js builds with `renderForms`), trimmed from the same stylesheet and flattened.
 * The look follows the viewer's theme tokens: the tint that marks a fillable box and the focus ring come from
 * `--odv-accent-ring` / `--odv-accent`, a required field from `--odv-error`. A page stays white in every theme,
 * so field text keeps the light colour scheme the layer is set to. Check boxes and radio buttons are drawn by
 * pdf.js onto canvases of their own (one per state) that the layer places next to the input; the input itself is
 * transparent and only decides which canvas shows. Rules with `:has()` are skipped by engines that lack it.
 */
const FIELDS = [
  '.annotationLayer .textWidgetAnnotation :is(input,textarea)',
  '.annotationLayer .choiceWidgetAnnotation select',
  '.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input',
]
const FIELD_RULES = `
${FIELDS.join(',')}{background-color:var(--odv-accent-ring,rgba(59,130,246,.18));border:1px solid transparent;box-sizing:border-box;
  font:calc(9px * var(--total-scale-factor)) sans-serif;height:100%;margin:0;vertical-align:top;width:100%;
  -webkit-user-select:auto;user-select:auto}
.annotationLayer .textWidgetAnnotation textarea{resize:none}
.annotationLayer .choiceWidgetAnnotation select option{padding:0}
.annotationLayer .buttonWidgetAnnotation.radioButton input{border-radius:50%}
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input{-webkit-appearance:none;-moz-appearance:none;appearance:none}
.annotationLayer .textWidgetAnnotation :is(input,textarea):required,.annotationLayer .choiceWidgetAnnotation select:required,
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input:required{outline:1.5px solid var(--odv-error,#b00020)}
.annotationLayer .textWidgetAnnotation :is(input,textarea)[disabled],.annotationLayer .choiceWidgetAnnotation select[disabled],
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input[disabled]{background:none;cursor:not-allowed}
.annotationLayer .textWidgetAnnotation :is(input,textarea):hover,.annotationLayer .choiceWidgetAnnotation select:hover,
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input:hover{border-color:var(--odv-accent,#3b82f6)}
.annotationLayer .textWidgetAnnotation :is(input,textarea)[disabled]:hover,.annotationLayer .choiceWidgetAnnotation select[disabled]:hover,
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) input[disabled]:hover{border-color:transparent}
${FIELDS.map((f) => `${f}:focus-visible`).join(',')}{background-color:transparent;border-color:var(--odv-accent,#3b82f6);
  border-radius:2px;outline:2px solid var(--odv-accent,#3b82f6);outline-offset:1px;box-shadow:0 0 0 4px var(--odv-accent-ring,rgba(59,130,246,.18))}
.annotationLayer .hasOwnCanvas:not(.sandboxModified) :is(input,textarea){display:none}
.annotationLayer .annotationContent{position:absolute;width:100%;height:100%;pointer-events:none}
.annotationLayer .odvOwnCanvas{pointer-events:none}
.annotationLayer[data-main-rotation="90"] .norotate{transform:rotate(270deg) translateX(-100%)}
.annotationLayer[data-main-rotation="180"] .norotate{transform:rotate(180deg) translate(-100%,-100%)}
.annotationLayer[data-main-rotation="270"] .norotate{transform:rotate(90deg) translateY(-100%)}
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) [data-canvas-name="checked"]:has(~ input:not(:checked)){display:none}
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton) [data-canvas-name="unchecked"]:has(~ input:checked){display:none}
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton):has([data-canvas-name="checked"]) input:checked,
.annotationLayer .buttonWidgetAnnotation:is(.checkBox,.radioButton):has([data-canvas-name="unchecked"]) input:not(:checked){background-color:transparent}
.annotationLayer .textWidgetAnnotation input.comb{--comb-width:0px;--comb-letter-spacing:calc(var(--comb-width) - 1ch);
  font-family:monospace;letter-spacing:var(--comb-letter-spacing);overflow-x:hidden;padding:0;
  text-indent:calc(var(--comb-offset,0) * var(--comb-width) + var(--comb-letter-spacing) / 2)}
`

/**
 * pdf.js layer styles, trimmed from `pdfjs-dist/web/pdf_viewer.css` (v6) and
 * flattened (no CSS nesting) for broader browser support. Injected once so
 * consumers don't have to import a stylesheet from the package.
 *
 * v6 layers size themselves from CSS variables that the viewer normally sets
 * on `.pdfViewer .page`; we define the same variables on `.odv-pdf-page` and
 * keep `--scale-factor` in sync with the rendered width.
 */
export const PDF_LAYER_CSS = `
.odv-pdf-page{--scale-factor:1;--user-unit:1;--total-scale-factor:calc(var(--scale-factor) * var(--user-unit));
  --scale-round-x:1px;--scale-round-y:1px}
.textLayer{color-scheme:only light;position:absolute;text-align:initial;inset:0;overflow:clip;opacity:1;
  line-height:1;letter-spacing:normal;word-spacing:normal;-webkit-text-size-adjust:none;text-size-adjust:none;
  forced-color-adjust:none;transform-origin:0 0;caret-color:CanvasText;z-index:2;
  --min-font-size:1;--text-scale-factor:calc(var(--total-scale-factor) * var(--min-font-size));
  --min-font-size-inv:calc(1 / var(--min-font-size))}
.textLayer.highlighting{touch-action:none}
.textLayer :is(span,br){color:transparent;position:absolute;white-space:pre;cursor:text;
  transform-origin:0% 0%;-webkit-user-select:text;user-select:text}
.textLayer > :not(.markedContent),.textLayer .markedContent span:not(.markedContent){z-index:1;--font-height:0;
  font-size:calc(var(--text-scale-factor) * var(--font-height));--scale-x:1;--rotate:0deg;
  transform:rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv))}
.textLayer .markedContent{display:contents}
.textLayer span[role="img"]{-webkit-user-select:none;user-select:none;cursor:default}
.textLayer ::selection{background:var(--odv-selection,rgba(59,130,246,.3))}
.textLayer br::selection{background:transparent}
.textLayer .endOfContent{display:block;position:absolute;inset:100% 0 0;z-index:0;cursor:default;
  -webkit-user-select:none;user-select:none}
.textLayer.selecting .endOfContent{top:0}
.annotationLayer{color-scheme:only light;position:absolute;inset:0;pointer-events:none;transform-origin:0 0;z-index:3}
.annotationLayer section{position:absolute;text-align:initial;pointer-events:auto;box-sizing:border-box;transform-origin:0 0}
.annotationLayer .linkAnnotation>a{position:absolute;font-size:1em;top:0;left:0;width:100%;height:100%}
.annotationLayer .linkAnnotation:not(.hasBorder)>a:hover{opacity:.2;background-color:rgb(255 255 0);
  box-shadow:0 2px 10px rgb(255 255 0)}
.annotationLayer .linkAnnotation.hasBorder:hover{background-color:rgb(255 255 0 / .2)}
.annotationLayer .hasBorder{background-size:100% 100%}
/* pdf.js lays the text and link layers out on the UNROTATED page (width/height from the raw page
   size) and tags them data-main-rotation; these are the transforms pdf_viewer.css pairs with that,
   so the layers turn with the rotated canvas. transform-origin is 0 0 (set above). */
.textLayer[data-main-rotation="90"],.annotationLayer[data-main-rotation="90"]{transform:rotate(90deg) translateY(-100%)}
.textLayer[data-main-rotation="180"],.annotationLayer[data-main-rotation="180"]{transform:rotate(180deg) translate(-100%,-100%)}
.textLayer[data-main-rotation="270"],.annotationLayer[data-main-rotation="270"]{transform:rotate(270deg) translateX(-100%)}
${FIELD_RULES}`

export function injectPdfLayerStyles(): void {
  ensureStyles('odv-pdf-layer-styles', PDF_LAYER_CSS)
}
