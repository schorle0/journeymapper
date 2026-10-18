// The layout's public API (docs/APP-CONTRACT.md sections 4.1 and 4.2): grid and service
// geometry, connector routing, hit testing, entity rects, dropping and the level metrics.
export { layoutGrid } from './grid.js';
export {
  dropIndicator,
  dropTarget,
  gridEntityRect,
  hitTestGrid,
  hitTestService,
  rectContains,
  serviceEntityRect,
  unionRect,
} from './hit.js';
export { LEVEL_METRICS } from './metrics.js';
export { routeConnectors } from './route.js';
export { layoutService } from './service.js';
export type {
  CardBox,
  CellBox,
  Connector,
  DropTarget,
  GridLayout,
  GridLayoutOptions,
  GridMetrics,
  Gutter,
  LaneRow,
  LayoutEntity,
  Point,
  Rect,
  ServiceLayout,
  ServiceMetrics,
  ServiceRow,
  StageColumn,
} from './types.js';
