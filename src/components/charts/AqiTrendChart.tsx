import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { AqiTrendPoint } from '../../types/aira';
import { MaterialIcon } from '../common/MaterialIcon';

interface AqiTrendChartProps {
  data: AqiTrendPoint[];
  stationName: string;
  compact?: boolean;
  emptyMessage?: string;
}

export const AqiTrendChart: React.FC<AqiTrendChartProps> = ({
  data,
  stationName,
  compact = false,
  emptyMessage,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const xAxisRef = useRef<SVGGElement | null>(null);
  const yAxisRef = useRef<SVGGElement | null>(null);
  const [width, setWidth] = useState<number>(compact ? 340 : 680);
  const [activeIndex, setActiveIndex] = useState<number>(Math.max(0, data.length - 1));
  const gradientId = useId();

  useEffect(() => {
    setActiveIndex(Math.max(0, data.length - 1));
  }, [data]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const initialWidth = Math.round(el.getBoundingClientRect().width);
    if (initialWidth > 0) {
      setWidth(initialWidth);
    }

    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry && entry.contentRect.width > 0) {
        setWidth(Math.round(entry.contentRect.width));
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const height = compact ? 185 : 230;
  const margin = compact
    ? { top: 14, right: 12, bottom: 26, left: 32 }
    : { top: 18, right: 18, bottom: 28, left: 38 };

  const innerWidth = Math.max(160, width - margin.left - margin.right);
  const innerHeight = Math.max(80, height - margin.top - margin.bottom);

  const stats = useMemo(() => {
    if (data.length === 0) {
      return { min: 0, max: 0, avg: 0 };
    }
    const aqis = data.map((d) => d.aqi);
    return {
      min: d3.min(aqis) ?? 0,
      max: d3.max(aqis) ?? 0,
      avg: Math.round(d3.mean(aqis) ?? 0),
    };
  }, [data]);

  const chartGeometry = useMemo(() => {
    if (data.length === 0) return null;

    const minAqi = d3.min(data, (d) => d.aqi) ?? 0;
    const maxAqi = d3.max(data, (d) => d.aqi) ?? 200;
    const yMin = Math.max(0, Math.floor((minAqi - 25) / 20) * 20);
    const yMax = Math.ceil((maxAqi + 25) / 20) * 20;

    const xScale = d3
      .scaleLinear()
      .domain([0, data.length - 1])
      .range([0, innerWidth]);

    const yScale = d3
      .scaleLinear()
      .domain([yMin, yMax])
      .nice()
      .range([innerHeight, 0]);

    const lineGenerator = d3
      .line<AqiTrendPoint>()
      .x((_, i) => xScale(i))
      .y((d) => yScale(d.aqi))
      .curve(d3.curveMonotoneX);

    const areaGenerator = d3
      .area<AqiTrendPoint>()
      .x((_, i) => xScale(i))
      .y0(innerHeight)
      .y1((d) => yScale(d.aqi))
      .curve(d3.curveMonotoneX);

    const linePath = lineGenerator(data) ?? '';
    const areaPath = areaGenerator(data) ?? '';
    const yTicks = yScale.ticks(4);
    const thresholdY = yScale(100);
    const showThreshold = 100 >= yScale.domain()[0] && 100 <= yScale.domain()[1];

    return {
      xScale,
      yScale,
      linePath,
      areaPath,
      yTicks,
      thresholdY,
      showThreshold,
    };
  }, [data, innerHeight, innerWidth]);

  useEffect(() => {
    if (!chartGeometry) return;

    if (xAxisRef.current) {
      const tickIndices =
        width < 400
          ? [0, 8, 16, data.length - 1]
          : compact || width < 640
          ? [0, 6, 12, 18, data.length - 1]
          : [0, 4, 8, 12, 16, 20, data.length - 1];
      const axisBottom = d3
        .axisBottom(chartGeometry.xScale)
        .tickValues(tickIndices.filter((i) => i >= 0 && i < data.length))
        .tickFormat((val) => {
          const idx = Math.round(Number(val));
          return data[idx]?.timeLabel ?? '';
        })
        .tickSizeOuter(0)
        .tickPadding(8);

      const sel = d3.select(xAxisRef.current);
      sel.call(axisBottom);
      sel.select('.domain').attr('stroke', '#c1c8c4').attr('stroke-opacity', 0.6);
      sel.selectAll('.tick line').attr('stroke', '#c1c8c4').attr('stroke-opacity', 0.4);
      sel
        .selectAll('.tick text')
        .attr('fill', '#414845')
        .style('font-size', compact ? '10px' : '11px')
        .style('font-family', 'Inter, sans-serif');
    }

    if (yAxisRef.current) {
      const axisLeft = d3
        .axisLeft(chartGeometry.yScale)
        .ticks(4)
        .tickSize(0)
        .tickPadding(8);

      const sel = d3.select(yAxisRef.current);
      sel.call(axisLeft);
      sel.select('.domain').remove();
      sel
        .selectAll('.tick text')
        .attr('fill', '#717975')
        .style('font-size', compact ? '10px' : '11px')
        .style('font-family', 'Inter, sans-serif');
    }
  }, [chartGeometry, compact, data]);

  const activePoint = data[activeIndex] ?? data[data.length - 1];

  const handlePointerMove = (e: React.PointerEvent<SVGRectElement>) => {
    if (!chartGeometry || data.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(innerWidth, e.clientX - rect.left));
    const idx = Math.round(chartGeometry.xScale.invert(relX));
    const clamped = Math.max(0, Math.min(data.length - 1, idx));
    setActiveIndex(clamped);
  };

  if (!chartGeometry || !activePoint) {
    return (
      <div className="flex flex-col gap-space-xs py-space-md text-on-surface-variant">
        <div className="flex items-center gap-2">
          <MaterialIcon name="show_chart" className="text-lg text-outline" />
          <span className="font-headline-sm text-headline-sm text-primary">
            Hourly Trajectory Unavailable
          </span>
        </div>
        <p className="font-body-sm text-body-sm">
          {emptyMessage ||
            'Hourly forecast or station series is not currently available from the backend.'}
        </p>
      </div>
    );
  }

  const isForecastSeries = activePoint.classification === 'forecast';
  const indexLabel =
    activePoint.indexSystem === 'european_aqi'
      ? 'EAQI'
      : activePoint.indexSystem === 'us_aqi'
      ? 'US AQI'
      : 'AQI';

  const activeX = chartGeometry.xScale(activeIndex);
  const activeY = chartGeometry.yScale(activePoint.aqi);

  return (
    <div className="flex flex-col gap-space-md w-full">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-space-xs">
        <div className="flex flex-col">
          <div className="flex items-center gap-2 flex-wrap">
            <h2
              className={
                compact
                  ? 'font-headline-sm text-headline-sm text-primary'
                  : 'font-headline-md text-headline-md text-primary'
              }
            >
              {isForecastSeries ? '24h Forecast Trajectory' : 'Last 24 Hours AQI Trend'}
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-surface-container text-on-surface-variant font-label-sm text-[11px] font-medium">
              {isForecastSeries
                ? 'Open-Meteo Model · Not Indian NAQI'
                : 'Sample 24h Station History'}
            </span>
          </div>
          <span className="font-body-sm text-body-sm text-on-surface-variant">
            {stationName} · Hover or tap any hour to inspect {indexLabel} &amp; PM2.5
          </span>
        </div>

        {/* Summary KPI Strip */}
        <div className="flex items-center gap-space-sm text-on-surface-variant font-label-sm text-label-sm tabular-nums shrink-0">
          <span className="px-2.5 py-1 rounded-lg bg-surface-container-low">
            Low <strong className="text-secondary">{stats.min}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-surface-container-low">
            Avg <strong className="text-primary">{stats.avg}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-surface-container-low">
            Peak <strong className="text-error">{stats.max}</strong>
          </span>
        </div>
      </div>

      {/* Selected Point Readout */}
      <div className="flex items-center justify-between flex-wrap gap-2 px-space-md py-2 rounded-xl bg-surface-container-low">
        <div className="flex items-center gap-2">
          <MaterialIcon name="show_chart" className="text-secondary text-lg" />
          <span className="font-label-md text-label-md text-primary">
            {activePoint.fullTimeLabel}
          </span>
        </div>
        <div className="flex items-center gap-space-sm font-label-md text-label-md tabular-nums">
          <span className="text-primary font-bold">
            {activePoint.aqi} {indexLabel}
          </span>
          <span className="text-outline">·</span>
          <span className="text-on-surface-variant">{activePoint.pm25} µg/m³ PM2.5</span>
          <span
            className={`px-2 py-0.5 rounded-full font-label-sm text-[11px] ${
              activePoint.aqi > 150
                ? 'bg-error-container text-on-error-container'
                : activePoint.aqi > 100
                ? 'bg-tertiary-fixed text-on-tertiary-fixed-variant'
                : 'bg-secondary-container text-on-secondary-fixed-variant'
            }`}
          >
            {activePoint.category}
          </span>
        </div>
      </div>

      {/* D3 SVG Canvas */}
      <div ref={containerRef} className="w-full max-w-full overflow-hidden">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="24-hour AQI trend line chart rendered with D3"
          className="block w-full max-w-full select-none overflow-hidden"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#346853" stopOpacity="0.32" />
              <stop offset="65%" stopColor="#b7efd4" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#fbf9f0" stopOpacity="0" />
            </linearGradient>
          </defs>

          <g transform={`translate(${margin.left}, ${margin.top})`}>
            {/* Horizontal grid lines */}
            {chartGeometry.yTicks.map((tick) => {
              const yPos = chartGeometry.yScale(tick);
              return (
                <line
                  key={tick}
                  x1={0}
                  x2={innerWidth}
                  y1={yPos}
                  y2={yPos}
                  stroke="#e4e3da"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
              );
            })}

            {/* Moderate 100 AQI Reference Line */}
            {chartGeometry.showThreshold && (
              <g>
                <line
                  x1={0}
                  x2={innerWidth}
                  y1={chartGeometry.thresholdY}
                  y2={chartGeometry.thresholdY}
                  stroke="#346853"
                  strokeOpacity={0.45}
                  strokeDasharray="5 4"
                  strokeWidth={1.25}
                />
                <text
                  x={innerWidth - 4}
                  y={chartGeometry.thresholdY - 5}
                  textAnchor="end"
                  fill="#346853"
                  style={{ fontSize: '10px', fontFamily: 'Inter, sans-serif', fontWeight: 600 }}
                >
                  Moderate Threshold (100)
                </text>
              </g>
            )}

            {/* D3 Area Fill */}
            <path d={chartGeometry.areaPath} fill={`url(#${gradientId})`} />

            {/* D3 Trend Line */}
            <path
              d={chartGeometry.linePath}
              fill="none"
              stroke="#00271d"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Vertical Guide for Active Point */}
            <line
              x1={activeX}
              x2={activeX}
              y1={0}
              y2={innerHeight}
              stroke="#346853"
              strokeOpacity={0.45}
              strokeDasharray="2 3"
              strokeWidth={1.5}
            />

            {/* Subtle Data Nodes */}
            {data.map((pt, idx) => {
              const cx = chartGeometry.xScale(idx);
              const cy = chartGeometry.yScale(pt.aqi);
              const isSelected = idx === activeIndex;
              if (!isSelected && idx % 3 !== 0 && idx !== data.length - 1) return null;
              return (
                <circle
                  key={pt.hourOffset}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 5.5 : 2.5}
                  fill={isSelected ? '#346853' : '#fbf9f0'}
                  stroke="#00271d"
                  strokeWidth={isSelected ? 2.5 : 1.5}
                />
              );
            })}

            {/* Active Halo */}
            <circle
              cx={activeX}
              cy={activeY}
              r={10}
              fill="#346853"
              fillOpacity={0.14}
              pointerEvents="none"
            />

            {/* D3 Axes */}
            <g ref={xAxisRef} transform={`translate(0, ${innerHeight})`} />
            <g ref={yAxisRef} />

            {/* Interactive Scrubbing Hit Area */}
            <rect
              x={0}
              y={0}
              width={innerWidth}
              height={innerHeight}
              fill="transparent"
              className="cursor-crosshair"
              onPointerMove={handlePointerMove}
              onPointerDown={handlePointerMove}
            />
          </g>
        </svg>
      </div>
    </div>
  );
};
