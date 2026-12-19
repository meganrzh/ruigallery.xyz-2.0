import React from 'react';
import { Brush, Eraser, Layers, MoveHorizontal, Plus, RotateCcw, Trash2 } from 'lucide-react';
import {
  CoverageDiagnostics,
  STROKE_OWNERSHIP_COLORS,
} from '../utils/calligraphyInkRegionEngine';
import {
  hasCustomWidthProfile,
  InspectorStrokeSpec,
  StrokeWidthStop,
} from '../utils/calligraphyVariableWidth';

export type BrushMode = 'add' | 'subtract';

export interface InkRegionPanelProps {
  isRegionMode: boolean;
  onActivateRegionMode: () => void;
  brushMode: BrushMode;
  onChangeBrushMode: (mode: BrushMode) => void;
  brushSize: number;
  onChangeBrushSize: (size: number) => void;
  regionOverlayOpacity: number;
  onChangeRegionOverlayOpacity: (opacity: number) => void;
  showOwnershipMap: boolean;
  onToggleOwnershipMap: (checked: boolean) => void;
  showCoverageDiagnostics: boolean;
  onToggleCoverageDiagnostics: (checked: boolean) => void;
  diagnostics: CoverageDiagnostics | null;
  isRegionReady: boolean;
  isSelectedRegionModified: boolean;
  onResetSelectedRegion: () => void;
  selectedStrokeIndex: number;
  editableSegmentId: string | undefined;
}

export const InkRegionControlSection: React.FC<InkRegionPanelProps> = ({
  isRegionMode,
  onActivateRegionMode,
  brushMode,
  onChangeBrushMode,
  brushSize,
  onChangeBrushSize,
  regionOverlayOpacity,
  onChangeRegionOverlayOpacity,
  showOwnershipMap,
  onToggleOwnershipMap,
  showCoverageDiagnostics,
  onToggleCoverageDiagnostics,
  diagnostics,
  isRegionReady,
  isSelectedRegionModified,
  onResetSelectedRegion,
  selectedStrokeIndex,
  editableSegmentId,
}) => {
  const assignedPct =
    diagnostics && diagnostics.totalInkPixels > 0
      ? ((diagnostics.assignedInkPixels / diagnostics.totalInkPixels) * 100).toFixed(2)
      : '—';

  const strokeColor = STROKE_OWNERSHIP_COLORS[selectedStrokeIndex]?.hex ?? '#1D4ED8';

  return (
    <section className="p-4 space-y-3.5" data-panel="ink-region-controls">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963] whitespace-nowrap">
            Ink Region &amp; Ownership
          </h3>
          <span
            className="inline-block w-2.5 h-2.5 shrink-0 border border-[#141413]/20"
            style={{ backgroundColor: strokeColor }}
            title={`Stroke #${selectedStrokeIndex} ownership color`}
          />
        </div>
        {isSelectedRegionModified && (
          <button
            type="button"
            onClick={onResetSelectedRegion}
            className="inline-flex items-center gap-1 text-[11px] font-mono-archival text-[#9E2A2B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset region</span>
          </button>
        )}
      </div>

      {/* Add / Subtract Mask Brush Switcher */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => {
            onActivateRegionMode();
            onChangeBrushMode('add');
          }}
          aria-pressed={isRegionMode && brushMode === 'add'}
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-mono-archival border transition-colors whitespace-nowrap cursor-pointer ${
            isRegionMode && brushMode === 'add'
              ? 'bg-[#1D4ED8] text-[#FBFBFA] border-[#1D4ED8]'
              : 'bg-[#FBFBFA] text-[#141413] border-[#DFDCD2] hover:border-[#141413]'
          }`}
        >
          <Brush className="w-3.5 h-3.5" />
          <span>Add Brush</span>
        </button>

        <button
          type="button"
          onClick={() => {
            onActivateRegionMode();
            onChangeBrushMode('subtract');
          }}
          aria-pressed={isRegionMode && brushMode === 'subtract'}
          className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-mono-archival border transition-colors whitespace-nowrap cursor-pointer ${
            isRegionMode && brushMode === 'subtract'
              ? 'bg-[#141413] text-[#FBFBFA] border-[#141413]'
              : 'bg-[#FBFBFA] text-[#141413] border-[#DFDCD2] hover:border-[#141413]'
          }`}
        >
          <Eraser className="w-3.5 h-3.5" />
          <span>Subtract Brush</span>
        </button>
      </div>

      {/* Brush Size & Region Overlay Opacity Sliders */}
      <div className="space-y-2.5">
        <label className="block space-y-1">
          <span className="flex items-center justify-between text-[11px] font-mono-archival text-[#5A5852]">
            <span>Brush size (artwork px)</span>
            <span className="tabular-nums">{brushSize}px</span>
          </span>
          <input
            type="range"
            min={6}
            max={96}
            step={2}
            value={brushSize}
            aria-label="Ink region brush size"
            onChange={(e) => onChangeBrushSize(parseInt(e.target.value, 10))}
            className="w-full accent-[#1D4ED8] cursor-pointer h-1.5"
          />
        </label>

        <label className="block space-y-1">
          <span className="flex items-center justify-between text-[11px] font-mono-archival text-[#5A5852]">
            <span>Region overlay opacity</span>
            <span className="tabular-nums">{Math.round(regionOverlayOpacity * 100)}%</span>
          </span>
          <input
            type="range"
            min={0.1}
            max={0.85}
            step={0.02}
            value={regionOverlayOpacity}
            aria-label="Ink region overlay opacity"
            onChange={(e) => onChangeRegionOverlayOpacity(parseFloat(e.target.value))}
            className="w-full accent-[#1D4ED8] cursor-pointer h-1.5"
          />
        </label>
      </div>

      {/* Ownership & Coverage Toggles */}
      <div className="space-y-2 pt-0.5 text-xs text-[#141413]">
        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showOwnershipMap}
              onChange={(e) => onToggleOwnershipMap(e.target.checked)}
              className="accent-[#1D4ED8] cursor-pointer"
            />
            <span>Stroke ownership map (all 14)</span>
          </span>
          <Layers className="w-3.5 h-3.5 text-[#8A877F]" aria-hidden="true" />
        </label>

        <label className="flex items-center justify-between gap-2 cursor-pointer">
          <span className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={showCoverageDiagnostics}
              onChange={(e) => onToggleCoverageDiagnostics(e.target.checked)}
              className="accent-[#D946EF] cursor-pointer"
            />
            <span>Highlight unassigned &amp; overlaps</span>
          </span>
        </label>
      </div>

      {/* Live Pixel Coverage Readout (unboxed archival mono typography) */}
      <div className="pt-1.5 border-t border-[#ECEAE2] space-y-1 font-mono-archival text-[11px] tabular-nums">
        {!isRegionReady ? (
          <p className="text-[#78756E]">Sampling original PNG alpha mask…</p>
        ) : (
          <>
            <div className="flex items-center justify-between text-[#5A5852]">
              <span>Covered ink</span>
              <span>
                {assignedPct}% · {diagnostics?.selectedSegmentPixels.toLocaleString() ?? 0} px in{' '}
                {(() => {
                  const m = editableSegmentId?.match(/^stroke-(\d+[a-z]?)/);
                  return m ? `#${m[1]}` : 'phase';
                })()}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#A21CAF]">
                Unassigned: {diagnostics?.unassignedInkPixels.toLocaleString() ?? 0} px
              </span>
              <span className="text-[#C2410C]">
                Overlaps: {diagnostics?.overlapInkPixels.toLocaleString() ?? 0} px
              </span>
            </div>
          </>
        )}
      </div>
    </section>
  );
};

export interface LocalWidthPanelProps {
  editableSegment: InspectorStrokeSpec;
  isWidthMode: boolean;
  onActivateWidthMode: () => void;
  showWidthHandles: boolean;
  onToggleWidthHandles: (checked: boolean) => void;
  activeStops: StrokeWidthStop[];
  selectedWidthStopIndex: number | null;
  onSelectWidthStop: (index: number | null) => void;
  onUpdateStopScale: (index: number, scale: number, recordHistory: boolean) => void;
  onBeginSliderDrag: () => void;
  onAddWidthStop: () => void;
  onRemoveWidthStop: (index: number) => void;
  onResetWidthProfile: () => void;
}

export const LocalWidthControlSection: React.FC<LocalWidthPanelProps> = ({
  editableSegment,
  isWidthMode,
  onActivateWidthMode,
  showWidthHandles,
  onToggleWidthHandles,
  activeStops,
  selectedWidthStopIndex,
  onSelectWidthStop,
  onUpdateStopScale,
  onBeginSliderDrag,
  onAddWidthStop,
  onRemoveWidthStop,
  onResetWidthProfile,
}) => {
  const isCustom = hasCustomWidthProfile(editableSegment.widthProfile);

  return (
    <section className="p-4 space-y-3" data-panel="local-width-controls">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-mono-archival text-[11px] uppercase tracking-[0.14em] text-[#6B6963]">
          Local Reveal Width
        </h3>
        <div className="flex items-center gap-2">
          {isCustom && (
            <button
              type="button"
              onClick={onResetWidthProfile}
              className="text-[11px] font-mono-archival text-[#9E2A2B] hover:underline whitespace-nowrap cursor-pointer"
            >
              Reset profile
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onActivateWidthMode();
              onAddWidthStop();
            }}
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono-archival border border-[#DFDCD2] bg-[#FBFBFA] text-[#141413] hover:border-[#141413] cursor-pointer"
            title="Add a local width control stop along the trajectory"
          >
            <Plus className="w-3 h-3" />
            <span>Stop</span>
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-[#141413] cursor-pointer">
          <input
            type="checkbox"
            checked={showWidthHandles}
            onChange={(e) => onToggleWidthHandles(e.target.checked)}
            className="accent-[#0F766E] cursor-pointer"
          />
          <span>Show perpendicular width handles</span>
        </label>

        {!isWidthMode && (
          <button
            type="button"
            onClick={onActivateWidthMode}
            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono-archival border border-[#DFDCD2] hover:border-[#0F766E] text-[#0F766E] whitespace-nowrap cursor-pointer"
          >
            <MoveHorizontal className="w-3 h-3" />
            <span>Edit Widths</span>
          </button>
        )}
      </div>

      {/* Compact per-stop controls synced with on-canvas perpendicular caliper handles */}
      <div className="space-y-2">
        {activeStops.map((stop, idx) => {
          const isSelected = selectedWidthStopIndex === idx;
          const effPx = Math.round(editableSegment.envelopeWidth * stop.scale);
          return (
            <div
              key={`${editableSegment.id}-stop-${idx}`}
              onClick={() => onSelectWidthStop(idx)}
              className={`px-2 py-1.5 border transition-colors ${
                isSelected
                  ? 'border-[#0F766E] bg-[#F0FDFA]/70'
                  : 'border-[#ECEAE2] bg-[#FBFBFA] hover:border-[#D8D5CB]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono-archival tabular-nums mb-1">
                <span className="text-[#5A5852]">
                  t={Math.round(stop.t * 100)}%
                </span>
                <div className="flex items-center gap-2">
                  <span className={Math.abs(stop.scale - 1) > 0.01 ? 'text-[#0F766E] font-medium' : 'text-[#5A5852]'}>
                    {stop.scale.toFixed(2)}× ({effPx}px)
                  </span>
                  {activeStops.length > 2 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveWidthStop(idx);
                      }}
                      aria-label={`Remove width stop at ${Math.round(stop.t * 100)} percent`}
                      className="text-[#8A877F] hover:text-[#9E2A2B] cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
              <input
                type="range"
                min={0.25}
                max={2.4}
                step={0.02}
                value={stop.scale}
                aria-label={`Local reveal width multiplier at ${Math.round(stop.t * 100)} percent`}
                onPointerDown={onBeginSliderDrag}
                onChange={(e) => onUpdateStopScale(idx, parseFloat(e.target.value), false)}
                className="w-full accent-[#0F766E] cursor-pointer h-1.5"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
};
