import { Maximize2, SlidersHorizontal } from 'lucide-react';
import type { ExportFormat, ProtectionConfig, ResizeMode } from '../types/studio';
import {
  formatQualitySummary,
  formatResizeSummary,
} from '../utils/watermarkEngine';

interface ResizeControlsProps {
  protection: ProtectionConfig;
  onChangeProtection: (patch: Partial<ProtectionConfig>) => void;
  compact?: boolean;
}

const MODE_OPTIONS: Array<{ id: ResizeMode; label: string }> = [
  { id: 'maxEdge', label: 'Cạnh dài' },
  { id: 'width', label: 'Rộng' },
  { id: 'height', label: 'Cao' },
  { id: 'percent', label: 'Tỷ lệ %' },
  { id: 'exact', label: 'W × H' },
];

const MAX_EDGE_PRESETS = [
  { value: 800, label: '800' },
  { value: 1080, label: '1080' },
  { value: 1200, label: '1200' },
  { value: 1400, label: '1400' },
  { value: 1600, label: '1600' },
  { value: 2048, label: '2048' },
  { value: 2560, label: '2560' },
  { value: 0, label: 'Gốc' },
];

const DIMENSION_PRESETS = [800, 1080, 1200, 1600, 1920, 2048];
const PERCENT_PRESETS = [25, 40, 50, 65, 75, 100];
const EXACT_PRESETS = [
  { label: 'Vuông 1:1', w: 1080, h: 1080 },
  { label: 'Dọc 4:5', w: 1080, h: 1350 },
  { label: 'Story 9:16', w: 1080, h: 1920 },
  { label: 'HD 16:9', w: 1920, h: 1080 },
];

const FORMAT_OPTIONS: Array<{ value: ExportFormat; label: string }> = [
  { value: 'image/jpeg', label: 'JPEG' },
  { value: 'image/webp', label: 'WebP' },
  { value: 'image/png', label: 'PNG' },
];

const QUALITY_PRESETS = [
  { value: 0.55, label: '55% Nhẹ' },
  { value: 0.75, label: '75% Chuẩn' },
  { value: 0.85, label: '85% Đẹp' },
  { value: 0.92, label: '92% Nét' },
];

export function ResizeControls({
  protection,
  onChangeProtection,
  compact = false,
}: ResizeControlsProps) {
  const resizeEnabled = protection.resizeEnabled !== false;
  const compressEnabled = protection.compressEnabled !== false;
  const mode: ResizeMode = protection.resizeMode || 'maxEdge';

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Maximize2 className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
          <span className="text-[13px] font-semibold text-[#F4F3EF]">
            Resize &amp; Chất lượng xuất
          </span>
        </div>
        <span className="text-[10px] font-mono text-[#E5A93B] tabular-nums truncate">
          {formatResizeSummary(protection)} · {formatQualitySummary(protection)}
        </span>
      </div>

      {/* Checkbox 1: Resize by ratio / dimensions */}
      <div className="rounded-lg bg-[#141416] border border-white/[0.08] p-3 space-y-2.5">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={resizeEnabled}
            onChange={(e) =>
              onChangeProtection({ resizeEnabled: e.target.checked })
            }
            className="mt-0.5 accent-[#E5A93B]"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#F4F3EF]">
                Resize theo tỷ lệ / kích thước
              </span>
              <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                {formatResizeSummary(protection)}
              </span>
            </div>
            <p className="text-[11px] text-[#71717A] mt-0.5">
              {resizeEnabled
                ? 'Chọn chế độ cạnh dài, rộng/cao, phần trăm (%) hoặc khung W×H.'
                : 'Đang tắt — giữ nguyên kích thước pixel gốc của ảnh.'}
            </p>
          </div>
        </label>

        {resizeEnabled && (
          <div className="space-y-2.5 pt-1 border-t border-white/[0.06]">
            {/* Resize mode tabs */}
            <div className="grid grid-cols-5 gap-1 p-0.5 rounded-md bg-[#0B0B0C] border border-white/[0.06]">
              {MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeProtection({ resizeMode: opt.id })}
                  className={`py-1.5 px-1 rounded text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    mode === opt.id
                      ? 'bg-[#222227] text-[#F4F3EF]'
                      : 'text-[#A1A1AA] hover:text-[#F4F3EF]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {mode === 'maxEdge' && (
              <div className="space-y-2">
                <div className="grid grid-cols-4 gap-1.5">
                  {MAX_EDGE_PRESETS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChangeProtection({ maxEdge: opt.value })}
                      className={`py-1.5 rounded-md text-[11px] font-mono tabular-nums border transition-colors cursor-pointer ${
                        protection.maxEdge === opt.value
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {!compact && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#A1A1AA] shrink-0">
                      Tuỳ chỉnh (px):
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={8000}
                      step={50}
                      value={protection.maxEdge}
                      onChange={(e) => {
                        const val = Math.max(
                          0,
                          Math.min(8000, parseInt(e.target.value || '0', 10) || 0)
                        );
                        onChangeProtection({ maxEdge: val });
                      }}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs font-mono text-[#F4F3EF]"
                    />
                    <span className="text-[11px] text-[#71717A] shrink-0">
                      0 = gốc
                    </span>
                  </div>
                )}
              </div>
            )}

            {mode === 'width' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#A1A1AA] shrink-0">
                    Chiều rộng (px):
                  </span>
                  <input
                    type="number"
                    min={100}
                    max={8000}
                    step={10}
                    value={protection.resizeWidth || 1200}
                    onChange={(e) => {
                      const val = Math.max(
                        16,
                        Math.min(8000, parseInt(e.target.value || '0', 10) || 0)
                      );
                      onChangeProtection({ resizeWidth: val });
                    }}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs font-mono text-[#F4F3EF]"
                  />
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {DIMENSION_PRESETS.map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => onChangeProtection({ resizeWidth: w })}
                      className={`py-1 rounded text-[10px] font-mono tabular-nums border cursor-pointer ${
                        protection.resizeWidth === w
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {w}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717A]">
                  Tự tính chiều cao để giữ nguyên tỷ lệ ảnh gốc.
                </p>
              </div>
            )}

            {mode === 'height' && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#A1A1AA] shrink-0">
                    Chiều cao (px):
                  </span>
                  <input
                    type="number"
                    min={100}
                    max={8000}
                    step={10}
                    value={protection.resizeHeight || 1200}
                    onChange={(e) => {
                      const val = Math.max(
                        16,
                        Math.min(8000, parseInt(e.target.value || '0', 10) || 0)
                      );
                      onChangeProtection({ resizeHeight: val });
                    }}
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs font-mono text-[#F4F3EF]"
                  />
                </div>
                <div className="grid grid-cols-6 gap-1">
                  {DIMENSION_PRESETS.map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => onChangeProtection({ resizeHeight: h })}
                      className={`py-1 rounded text-[10px] font-mono tabular-nums border cursor-pointer ${
                        protection.resizeHeight === h
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {h}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717A]">
                  Tự tính chiều rộng để giữ nguyên tỷ lệ ảnh gốc.
                </p>
              </div>
            )}

            {mode === 'percent' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A1A1AA]">Tỷ lệ kích thước</span>
                  <span className="font-mono tabular-nums text-[#E4E4E7]">
                    {Math.round(protection.resizePercent || 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={10}
                  max={100}
                  step={5}
                  value={Math.min(
                    100,
                    Math.max(10, protection.resizePercent || 50)
                  )}
                  onChange={(e) =>
                    onChangeProtection({
                      resizePercent: parseInt(e.target.value, 10),
                    })
                  }
                />
                <div className="grid grid-cols-6 gap-1">
                  {PERCENT_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onChangeProtection({ resizePercent: p })}
                      className={`py-1 rounded text-[10px] font-mono tabular-nums border cursor-pointer ${
                        protection.resizePercent === p
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {p}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mode === 'exact' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[11px] text-[#A1A1AA]">
                    <span>Rộng (px)</span>
                    <input
                      type="number"
                      min={100}
                      max={8000}
                      step={10}
                      value={protection.resizeWidth || 1080}
                      onChange={(e) => {
                        const val = Math.max(
                          16,
                          Math.min(
                            8000,
                            parseInt(e.target.value || '0', 10) || 0
                          )
                        );
                        onChangeProtection({ resizeWidth: val });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs font-mono text-[#F4F3EF]"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-[#A1A1AA]">
                    <span>Cao (px)</span>
                    <input
                      type="number"
                      min={100}
                      max={8000}
                      step={10}
                      value={protection.resizeHeight || 1350}
                      onChange={(e) => {
                        const val = Math.max(
                          16,
                          Math.min(
                            8000,
                            parseInt(e.target.value || '0', 10) || 0
                          )
                        );
                        onChangeProtection({ resizeHeight: val });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-md bg-[#0B0B0C] border border-white/[0.12] text-xs font-mono text-[#F4F3EF]"
                    />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {EXACT_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        onChangeProtection({
                          resizeWidth: preset.w,
                          resizeHeight: preset.h,
                        })
                      }
                      className={`py-1.5 px-2 rounded text-[11px] border transition-colors cursor-pointer ${
                        protection.resizeWidth === preset.w &&
                        protection.resizeHeight === preset.h
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {preset.label}{' '}
                      <span className="font-mono text-[10px] opacity-75">
                        ({preset.w}×{preset.h})
                      </span>
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-[#71717A]">
                  Tự căn giữa cắt khung (crop) để ảnh không bị méo mặt.
                </p>
              </div>
            )}

            {mode !== 'exact' && (
              <label className="flex items-center gap-2 text-xs text-[#D4D4D8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(protection.resizeAllowUpscale)}
                  onChange={(e) =>
                    onChangeProtection({ resizeAllowUpscale: e.target.checked })
                  }
                  className="accent-[#E5A93B]"
                />
                <span>Cho phép phóng to ảnh nhỏ hơn kích thước đích</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Checkbox 2: Image quality & format compression */}
      <div className="rounded-lg bg-[#141416] border border-white/[0.08] p-3 space-y-2.5">
        <label className="flex items-start gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={compressEnabled}
            onChange={(e) =>
              onChangeProtection({ compressEnabled: e.target.checked })
            }
            className="mt-0.5 accent-[#E5A93B]"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#F4F3EF]">
                <SlidersHorizontal className="w-3 h-3 text-[#E5A93B]" />
                <span>Chọn chất lượng ảnh &amp; nén</span>
              </span>
              <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
                {formatQualitySummary(protection)}
              </span>
            </div>
            <p className="text-[11px] text-[#71717A] mt-0.5">
              {compressEnabled
                ? 'Tuỳ chỉnh định dạng và mức chất lượng để giảm dung lượng.'
                : 'Đang tắt — xuất chất lượng cao nhất (95%).'}
            </p>
          </div>
        </label>

        {compressEnabled && (
          <div className="space-y-2.5 pt-1 border-t border-white/[0.06]">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#A1A1AA]">Định dạng xuất</span>
              <div className="flex items-center gap-1">
                {FORMAT_OPTIONS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => onChangeProtection({ format: f.value })}
                    className={`px-2.5 py-1 rounded text-[11px] font-mono border transition-colors cursor-pointer ${
                      protection.format === f.value
                        ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                        : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {protection.format !== 'image/png' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#A1A1AA]">Mức chất lượng ảnh</span>
                  <span className="font-mono tabular-nums text-[#E5A93B]">
                    {Math.round(protection.quality * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  className="studio-slider"
                  min={0.4}
                  max={0.95}
                  step={0.01}
                  value={protection.quality}
                  onChange={(e) =>
                    onChangeProtection({ quality: parseFloat(e.target.value) })
                  }
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {QUALITY_PRESETS.map((q) => (
                    <button
                      key={q.value}
                      type="button"
                      onClick={() => onChangeProtection({ quality: q.value })}
                      className={`py-1 rounded text-[10px] font-mono tabular-nums border cursor-pointer ${
                        Math.abs(protection.quality - q.value) < 0.02
                          ? 'bg-[#E5A93B]/15 border-[#E5A93B] text-[#F5E6C4]'
                          : 'bg-[#19191D] border-white/[0.06] text-[#A1A1AA] hover:text-[#F4F3EF]'
                      }`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
