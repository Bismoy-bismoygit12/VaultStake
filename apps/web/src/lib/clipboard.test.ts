import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from './clipboard';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('copyTextToClipboard', () => {
  it('uses navigator.clipboard.writeText when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    await expect(copyTextToClipboard('0xabc123')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('0xabc123');
  });

  it('falls back safely without throwing when navigator.clipboard is undefined', async () => {
    vi.stubGlobal('navigator', {});
    const textarea = {
      value: '',
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      focus: vi.fn(),
      select: vi.fn(),
      setSelectionRange: vi.fn(),
    };
    const appendChild = vi.fn();
    const removeChild = vi.fn();
    const execCommand = vi.fn().mockReturnValue(true);

    vi.stubGlobal('HTMLElement', class {});
    vi.stubGlobal('document', {
      body: { appendChild, removeChild },
      activeElement: null,
      createElement: vi.fn().mockReturnValue(textarea),
      execCommand,
    });

    await expect(copyTextToClipboard('0xdef456')).resolves.toBe(true);
    expect(textarea.value).toBe('0xdef456');
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(removeChild).toHaveBeenCalledWith(textarea);
  });

  it('falls back safely when navigator.clipboard.writeText rejects and document is missing', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    vi.stubGlobal('document', undefined);

    await expect(copyTextToClipboard('cosmos1xyz')).resolves.toBe(false);
  });
});
