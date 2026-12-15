import { memo } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { TriangleAlert, X } from "lucide-react";
import type { Device } from "../lib/model";
import { t } from "../lib/i18n/core";
import { useLang } from "../lib/i18n";

interface UninstallDialogProps {
  device: Device | null;
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

function UninstallDialog({
  device,
  open,
  busy,
  onOpenChange,
  onConfirm,
}: UninstallDialogProps) {
  useLang();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="vx-dialog-overlay" />
        <Dialog.Content className="vx-dialog-content" aria-describedby={undefined}>
          <div className="vx-dialog-head">
            <Dialog.Title className="vx-dialog-title">{t("uninstall.title")}</Dialog.Title>
            <Dialog.Close className="vx-dialog-close" aria-label={t("close")} disabled={busy}>
              <X size={16} />
            </Dialog.Close>
          </div>
          <div className="uninstall-body">
            <div className="uninstall-icon">
              <TriangleAlert size={20} />
            </div>
            <div className="uninstall-main">
              <p className="uninstall-text">
                {t("uninstall.confirmText", { name: device?.name ?? t("device.this") })}
              </p>
              <p className="uninstall-note">
                {t("uninstall.note")}
              </p>
            </div>
          </div>
          <div className="uninstall-actions">
            <button className="pill" type="button" disabled={busy} onClick={() => onOpenChange(false)}>
              {t("cancel")}
            </button>
            <button className="pill danger-btn" type="button" disabled={busy} onClick={onConfirm}>
              {busy && <span className="vx-spinner" aria-hidden="true" />}
              {busy ? t("uninstall.inProgress") : t("uninstall.confirm")}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default memo(UninstallDialog);
