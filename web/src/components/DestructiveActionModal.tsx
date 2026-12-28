// The confirmation of something destructive, with an optional phrase to type and a line naming what cannot be undone.
import { TriangleAlert } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { Input } from "./Input";
import {
  Modal,
  ModalAction,
  ModalActions,
  ModalBody,
  ModalHeader,
  ModalSubtitle,
  ModalTitle,
} from "./Modal";

type Props = {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
  description?: ReactNode;
  irreversibleDescription?: ReactNode;
  /** The exact text to type before confirming enables. */
  verificationPhrase?: string;
  verificationLabel?: string;
  confirmLabel: string;
  loading?: boolean;
  error?: string | Error | null;
  inline?: boolean;
};

export function DestructiveActionModal(props: Props) {
  const {
    open,
    onCancel,
    onConfirm,
    verificationPhrase: phrase,
    verificationLabel,
    loading,
    inline,
  } = props;
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const promptId = useId();
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const matches = !phrase || typed === phrase;
  const error =
    props.error instanceof Error ? props.error.message : props.error;
  const close = () => {
    if (!loading) onCancel();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (matches && !loading) onConfirm();
  };
  return (
    <Modal
      open={open}
      onClose={close}
      alert
      inline={inline}
      initialFocus={phrase ? input : cancel}
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-6">
        <ModalBody>
          <ModalHeader>
            <ModalTitle>{props.title}</ModalTitle>
            {props.description && (
              <ModalSubtitle>{props.description}</ModalSubtitle>
            )}
          </ModalHeader>
          {props.irreversibleDescription && (
            <div className="flex gap-2 rounded-2xl bg-destructive/10 px-4 py-3 text-destructive">
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{props.irreversibleDescription}</span>
            </div>
          )}
          {phrase && (
            <div className="flex flex-col gap-1.5">
              <label id={promptId} htmlFor={inputId}>
                To confirm, type{" "}
                {verificationLabel ? `the ${verificationLabel} ` : ""}
                <b translate="no">“{phrase}”</b>
              </label>
              <Input
                ref={input}
                id={inputId}
                size="small"
                name="verification"
                value={typed}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                disabled={loading}
                aria-labelledby={promptId}
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
        </ModalBody>
        <ModalActions>
          <ModalAction
            ref={cancel}
            variant="secondary"
            disabled={loading}
            onClick={close}
          >
            Cancel
          </ModalAction>
          <ModalAction
            typeName="submit"
            variant="error"
            disabled={!matches}
            loading={loading}
          >
            {props.confirmLabel}
          </ModalAction>
        </ModalActions>
      </form>
    </Modal>
  );
}
