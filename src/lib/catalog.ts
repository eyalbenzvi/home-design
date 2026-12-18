/** קטלוג רהיטים ומוצרים נפוצים במידות מקובלות, להוספה מהירה. המידות במטרים. */
import type { FurnitureKind } from './scene3d';

export interface CatalogItem { name: string; kind: FurnitureKind; width: number; depth: number; height?: number }
export interface CatalogGroup { title: string; items: CatalogItem[] }

export const CATALOG: readonly CatalogGroup[] = [
  { title: 'סלון', items: [
    { name: 'ספה דו מושבית', kind: 'sofa', width: 1.6, depth: 0.9 },
    { name: 'ספה תלת מושבית', kind: 'sofa', width: 2.2, depth: 0.95 },
    { name: 'כורסה', kind: 'armchair', width: 0.85, depth: 0.85 },
    { name: 'שולחן סלון', kind: 'coffee', width: 1.1, depth: 0.6 },
    { name: 'מזנון טלוויזיה', kind: 'tv', width: 1.8, depth: 0.45 },
    { name: 'כוננית ספרים', kind: 'shelf', width: 0.9, depth: 0.35 },
    { name: 'שטיח', kind: 'rug', width: 2.3, depth: 1.6 },
    { name: 'עציץ גדול', kind: 'plant', width: 0.5, depth: 0.5 },
  ] },
  { title: 'חדר שינה', items: [
    { name: 'מיטה זוגית 160', kind: 'bed', width: 1.6, depth: 2.0 },
    { name: 'מיטה זוגית 180', kind: 'bed', width: 1.8, depth: 2.0 },
    { name: 'מיטת יחיד', kind: 'bed', width: 0.9, depth: 1.9 },
    { name: 'מיטת תינוק', kind: 'bed', width: 0.7, depth: 1.3 },
    { name: 'ארון בגדים 2 דלתות', kind: 'wardrobe', width: 1.0, depth: 0.6, height: 2.4 },
    { name: 'ארון בגדים 4 דלתות', kind: 'wardrobe', width: 2.0, depth: 0.6, height: 2.4 },
    { name: 'שידת מגירות', kind: 'cabinet', width: 0.9, depth: 0.45 },
    { name: 'שידת לילה', kind: 'coffee', width: 0.45, depth: 0.4, height: 0.5 },
  ] },
  { title: 'מטבח ופינת אוכל', items: [
    { name: 'שולחן אוכל ל-4', kind: 'table', width: 1.2, depth: 0.8 },
    { name: 'שולחן אוכל ל-6', kind: 'table', width: 1.6, depth: 0.9 },
    { name: 'שולחן אוכל ל-8', kind: 'table', width: 2.0, depth: 1.0 },
    { name: 'כיסא', kind: 'chair', width: 0.45, depth: 0.5 },
    { name: 'מקרר', kind: 'fridge', width: 0.7, depth: 0.7, height: 1.8 },
    { name: 'מקרר 4 דלתות', kind: 'fridge', width: 0.9, depth: 0.75, height: 1.85 },
    { name: 'תנור משולב', kind: 'appliance', width: 0.6, depth: 0.6, height: 0.9 },
    { name: 'מדיח כלים', kind: 'appliance', width: 0.6, depth: 0.6 },
    { name: 'ארון מטבח תחתון (מטר)', kind: 'cabinet', width: 1.0, depth: 0.6, height: 0.9 },
  ] },
  { title: 'עבודה, כביסה ואחסון', items: [
    { name: 'שולחן עבודה', kind: 'desk', width: 1.4, depth: 0.7 },
    { name: 'כיסא משרדי', kind: 'chair', width: 0.6, depth: 0.6 },
    { name: 'מכונת כביסה', kind: 'appliance', width: 0.6, depth: 0.6 },
    { name: 'מייבש כביסה', kind: 'appliance', width: 0.6, depth: 0.6 },
    { name: 'ארונית נעליים', kind: 'cabinet', width: 0.8, depth: 0.35, height: 1.1 },
    { name: 'מדפי אחסון', kind: 'shelf', width: 0.9, depth: 0.4, height: 1.8 },
  ] },
];
