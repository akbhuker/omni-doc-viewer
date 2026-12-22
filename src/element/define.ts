// Importing this file registers <omni-doc-viewer>. It is the package's only module with an import-time effect
// (see "sideEffects" in package.json); use `defineDocViewerElement()` from 'omni-doc-viewer/element' to choose the tag.
import { defineDocViewerElement } from './index'

defineDocViewerElement()
