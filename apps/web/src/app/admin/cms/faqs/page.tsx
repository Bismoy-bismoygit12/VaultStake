'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { apiFetch } from '@/lib/api';

interface FaqRow {
  id: string;
  category: string;
  questionEn: string;
  questionBn: string;
  answerEn: string;
  answerBn: string;
  sortOrder: number;
  isPublished: boolean;
}

export default function AdminCmsFaqsPage() {
  const { notify, confirmAction } = useAdmin();
  const [faqs, setFaqs] = useState<FaqRow[]>([]);
  const [editId, setEditId] = useState<string | null>(null);
  const [category, setCategory] = useState('General');
  const [questionEn, setQuestionEn] = useState('');
  const [questionBn, setQuestionBn] = useState('');
  const [answerEn, setAnswerEn] = useState('');
  const [answerBn, setAnswerBn] = useState('');
  const [sortOrder, setSortOrder] = useState(1);

  function loadFaqs() {
    apiFetch<{ faqs: FaqRow[] }>('/admin/cms/overview')
      .then((res) => setFaqs(res.faqs ?? []))
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load FAQs'));
  }

  useEffect(() => {
    loadFaqs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetForm() {
    setEditId(null);
    setCategory('General');
    setQuestionEn('');
    setQuestionBn('');
    setAnswerEn('');
    setAnswerBn('');
    setSortOrder(faqs.length + 1);
  }

  async function saveFaq(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editId) {
        await apiFetch(`/admin/cms/v2/faq/${editId}`, {
          method: 'PATCH',
          body: JSON.stringify({
            category,
            questionEn,
            questionBn: questionBn || questionEn,
            answerEn,
            answerBn: answerBn || answerEn,
            sortOrder: Number(sortOrder),
          }),
        });
        notify('success', 'FAQ updated.');
      } else {
        await apiFetch('/admin/cms/faq', {
          method: 'POST',
          body: JSON.stringify({
            category,
            questionEn,
            questionBn: questionBn || questionEn,
            answerEn,
            answerBn: answerBn || answerEn,
            sortOrder: Number(sortOrder),
          }),
        });
        notify('success', 'FAQ created.');
      }
      resetForm();
      loadFaqs();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save FAQ');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold">CMS — FAQ Management</h1>
        <p className="text-xs text-[var(--text-muted)]">
          Add, edit, reorder, publish/hide, and remove FAQs across categories.
        </p>
      </div>

      <form onSubmit={(e) => void saveFaq(e)} className="panel-card space-y-3 p-4 sm:p-5 text-xs">
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            required
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            placeholder="Category"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="number"
            value={sortOrder}
            onChange={(e) => setSortOrder(Number(e.target.value))}
            placeholder="Display Order"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          {editId ? (
            <button
              type="button"
              onClick={resetForm}
              className="w-full rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-[var(--text-muted)]"
            >
              Cancel Edit
            </button>
          ) : null}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <input
            type="text"
            required
            value={questionEn}
            onChange={(e) => setQuestionEn(e.target.value)}
            placeholder="Question (EN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="text"
            value={questionBn}
            onChange={(e) => setQuestionBn(e.target.value)}
            placeholder="Question (BN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <textarea
            rows={3}
            required
            value={answerEn}
            onChange={(e) => setAnswerEn(e.target.value)}
            placeholder="Answer (EN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
          <textarea
            rows={3}
            value={answerBn}
            onChange={(e) => setAnswerBn(e.target.value)}
            placeholder="Answer (BN)"
            className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          />
        </div>
        <button
          type="submit"
          className="rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          {editId ? 'Update FAQ' : 'Add FAQ'}
        </button>
      </form>

      <div className="panel-card space-y-2.5 p-4 sm:p-5 text-xs">
        {faqs.map((f) => (
          <div
            key={f.id}
            className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 sm:flex-row sm:items-center"
          >
            <div className="min-w-0 flex-1">
              <p className="break-words font-semibold">
                #{f.sortOrder} [{f.category}] {f.questionEn}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{f.answerEn}</p>
            </div>
            <div className="flex flex-wrap shrink-0 gap-2">
              <button
                type="button"
                onClick={() =>
                  void apiFetch(`/admin/cms/v2/faq/${f.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({ isPublished: !f.isPublished }),
                  }).then(loadFaqs)
                }
                className="rounded border border-[var(--border-subtle)] px-2.5 py-1"
              >
                {f.isPublished ? 'Published' : 'Hidden'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditId(f.id);
                  setCategory(f.category);
                  setQuestionEn(f.questionEn);
                  setQuestionBn(f.questionBn);
                  setAnswerEn(f.answerEn);
                  setAnswerBn(f.answerBn);
                  setSortOrder(f.sortOrder);
                }}
                className="text-[var(--brand)] hover:underline"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() =>
                  confirmAction({
                    title: 'Delete FAQ',
                    message: `Delete "${f.questionEn}"?`,
                    destructive: true,
                    onConfirm: async () => {
                      await apiFetch(`/admin/cms/faq/${f.id}`, { method: 'DELETE' });
                      notify('success', 'FAQ deleted.');
                      loadFaqs();
                    },
                  })
                }
                className="text-[var(--negative)] hover:underline"
              >
                Delete
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
