'use client';

import React from 'react';

export interface ColumnDef<T> {
  key: string;
  header: React.ReactNode;
  align?: 'left' | 'right' | 'center';
  className?: string;
  render: (row: T) => React.ReactNode;
}

export function DataTable<T>({
  rows,
  columns,
  getKey,
  renderMobileCard,
  onRowClick,
}: {
  rows: T[];
  columns: Array<ColumnDef<T>>;
  getKey: (row: T) => string;
  renderMobileCard: (row: T) => React.ReactNode;
  onRowClick?: (row: T) => void;
}) {
  return (
    <>
      {/* Desktop Table (md and up) */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-[var(--border)] text-sm font-normal text-[var(--text-muted)]">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`px-2.5 py-3 font-normal lg:px-4 lg:py-3.5 ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                  } ${col.className ?? ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {rows.map((row) => (
              <tr
                key={getKey(row)}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={`h-[68px] transition-colors hover:bg-[var(--panel-hover)] ${
                  onRowClick ? 'cursor-pointer' : ''
                }`}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-2.5 py-3 text-sm lg:px-4 ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    } ${col.className ?? ''}`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Cards (below md) */}
      <div className="divide-y divide-[var(--border)] md:hidden">
        {rows.map((row) => (
          <div key={getKey(row)} className="p-4 transition-colors hover:bg-[var(--panel-hover)]">
            {renderMobileCard(row)}
          </div>
        ))}
      </div>
    </>
  );
}
