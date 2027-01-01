'use client';

import { useState } from 'react';
import { useLocale } from '@/components/locale';
import { Button, ErrorNote, Modal, Notice } from '@/components/ui';
import { api } from '@/lib/client';

interface Props {
  id: string;
  filename: string;
  status: string;
  /** Where to go / what to refresh once the document is gone. */
  onDeleted: () => void;
  className?: string;
}

/**
 * Deleting a document uploaded by mistake. The confirmation differs by state,
 * because the consequences do: an unreviewed document simply disappears, while an
 * approved one takes its ledger entry with it and changes the tax position. Both
 * cases are confirmed in a dialog, never by an icon that fires on click.
 */
export function DeleteDocumentButton({ id, filename, status, onDeleted, className }: Props) {
  const { locale } = useLocale();
  const sq = locale === 'sq';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approved = status === 'APPROVED';

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/v1/documents/${id}`, {
        method: 'DELETE',
        body: JSON.stringify({ acknowledgeApproved: approved }),
      });
      setOpen(false);
      onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Delete failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        variant="ghost"
        className={className ?? 'text-2xs'}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        {sq ? 'Fshi' : 'Delete'}
      </Button>

      <Modal
        open={open}
        title={sq ? 'Fshi dokumentin' : 'Delete the document'}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
              {sq ? 'Anulo' : 'Cancel'}
            </Button>
            <Button variant="danger" onClick={remove} disabled={busy}>
              {busy ? (sq ? 'Duke fshirë…' : 'Deleting…') : sq ? 'Fshi dokumentin' : 'Delete document'}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          {error ? <ErrorNote message={error} /> : null}
          <p className="text-sm text-ink">
            <span className="font-medium">{filename}</span>
          </p>
          <Notice tone="warn">
            <p className="text-xs">
              {sq
                ? 'Dokumenti, leximi automatik dhe skedari i ruajtur fshihen përgjithmonë. Vetëm shënimi në auditim mbetet.'
                : 'The document, its automatic reading and the stored file are deleted permanently. Only the audit entry stays.'}
            </p>
            {approved ? (
              <p className="mt-2 text-xs font-medium">
                {sq
                  ? 'Ky dokument është aprovuar: shënimi në libër hiqet bashkë me të dhe pozicioni tatimor rillogaritet. Nëse periudha është deklaruar tashmë, fshirja refuzohet — duhet më parë të korrigjosh deklaratën.'
                  : 'This document is approved: its ledger entry is removed with it and the tax position is recalculated. If the period is already declared, the deletion is refused — amend the declaration first.'}
              </p>
            ) : (
              <p className="mt-2 text-xs">
                {sq
                  ? 'Nuk ka hyrë në libër, ndaj librat dhe deklaratat nuk ndryshojnë.'
                  : 'It never entered the ledger, so your books and declarations do not change.'}
              </p>
            )}
          </Notice>
        </div>
      </Modal>
    </>
  );
}
