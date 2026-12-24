"use client";

import { createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { shrinkChosenPhotos } from "@/lib/shrink-photo";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { ActionState, FormAction } from "@/lib/forms/state";

const FormContext = createContext<ActionState>({});

// The toast fires from the wrapper, not an effect: the button that triggered an
// action is often gone after the refresh, and its effect would never run.
function withToast(action: FormAction, errors = true): FormAction {
  return async (previous, formData) => {
    const state = await action(previous, formData);
    if (state.message && (state.ok || errors)) (state.ok ? toast.success : toast.error)(state.message);
    return state;
  };
}

// Buttons stay disabled until the page's JavaScript is running. Before that a
// click would either be lost or fall back to a native submission.
const subscribeNever = () => () => {};
export function useHydrated() {
  return useSyncExternalStore(subscribeNever, () => true, () => false);
}

export function Submit({ children, variant, size, className }: { children: ReactNode; variant?: "default" | "navy" | "outline" | "destructive" | "secondary" | "ghost"; size?: "default" | "sm" | "lg"; className?: string }) {
  const { pending } = useFormStatus();
  const hydrated = useHydrated();
  return (
    <Button type="submit" variant={variant} size={size ?? "lg"} disabled={pending || !hydrated} className={className}>
      {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

export function ActionForm({ action, submit, children, className, reset, submitClass }: { action: FormAction; submit?: ReactNode; children: ReactNode; className?: string; reset?: boolean; submitClass?: string }) {
  const [state, dispatch] = useActionState(withToast(action, false), {});
  // Errors stay on the form until the next try. A toast would vanish and leave
  // someone wondering why nothing happened.
  const error = !state.ok && state.message && !Object.values(state.fieldErrors ?? {}).includes(state.message) ? state.message : null;
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (reset && state.ok) ref.current?.reset();
  }, [state, reset]);
  // Dispatching by hand opts out of React's automatic form reset, so what
  // someone typed survives a validation error. The submit button's name and
  // value travel with the event's submitter.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    startTransition(() => dispatch(formData));
  };
  return (
    <FormContext.Provider value={state}>
      {/* method="post" keeps field values, passwords included, out of the URL if the
          browser ever submits natively. */}
      <form ref={ref} method="post" onSubmit={onSubmit} className={cn("grid gap-4", className)}>
        {children}
        {error && <p role="alert" className="col-span-full rounded-xl bg-destructive/10 px-3 py-2 text-sm font-medium text-destructive">{error}</p>}
        {submit && <div className={submitClass}><Submit>{submit}</Submit></div>}
      </form>
    </FormContext.Provider>
  );
}

type FieldProps = {
  name: string;
  label: string;
  type?: string;
  defaultValue?: string | number | null;
  required?: boolean;
  placeholder?: string;
  hint?: string;
  options?: { value: string; label: string }[];
  emptyOption?: string;
  rows?: number;
  className?: string;
  autoComplete?: string;
  inputMode?: "numeric" | "decimal" | "tel" | "email";
  step?: string;
  min?: string | number;
  max?: string | number;
  accept?: string;
  capture?: "environment";
  multiple?: boolean;
  /** For choices that change other fields. Selects only. */
  onSelect?: (value: string) => void;
};

const selectClass = "h-10 w-full rounded-xl border border-input bg-card px-3 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 disabled:opacity-50";

export function Field({ name, label, options, emptyOption, rows, hint, className, defaultValue, type = "text", onSelect, ...rest }: FieldProps) {
  const { fieldErrors } = useContext(FormContext);
  const error = fieldErrors?.[name];
  const uid = useId();
  const id = `f-${name}-${uid}`;
  const shared = { id, name, "aria-invalid": error ? true : undefined, "aria-describedby": error || hint ? `${id}-note` : undefined };
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <Label htmlFor={id}>
        {label}
        {rest.required && <span className="text-destructive" aria-hidden> *</span>}
      </Label>
      {options ? (
        <select {...shared} className={selectClass} defaultValue={defaultValue ?? ""} required={rest.required} onChange={onSelect && ((e) => onSelect(e.currentTarget.value))}>
          {emptyOption !== undefined && <option value="">{emptyOption}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      ) : rows ? (
        <Textarea {...shared} rows={rows} defaultValue={defaultValue ?? ""} required={rest.required} placeholder={rest.placeholder} />
      ) : (
        <Input {...shared} {...rest} onChange={type === "file" ? (e) => void shrinkChosenPhotos(e.currentTarget) : undefined} type={type} defaultValue={type === "file" ? undefined : (defaultValue ?? "")} />
      )}
      {(error || hint) && <p id={`${id}-note`} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground")}>{error ?? hint}</p>}
    </div>
  );
}

export function CheckField({ name, label, defaultChecked, hint }: { name: string; label: string; defaultChecked?: boolean; hint?: string }) {
  // A switch for on/off settings. It still posts as a normal "on" field, so the
  // existing server actions read it exactly as they read a checkbox.
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 rounded-xl border border-border bg-card px-3.5 py-3 text-sm">
      <span className="min-w-0">
        <span className="block font-medium text-primary">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch name={name} defaultChecked={defaultChecked} value="on" aria-label={label} />
    </label>
  );
}

/** A tick box for statements a person agrees to or confirms, as opposed to a setting they switch on. */
export function ConsentField({ name, label, required }: { name: string; label: string; required?: boolean }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card px-3.5 py-3 text-sm text-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/40">
      <input type="checkbox" name={name} required={required} className="mt-0.5 size-5 shrink-0 accent-[var(--brand-ink)]" />
      <span className="min-w-0">{label}</span>
    </label>
  );
}

// One-click server action, with an optional confirmation dialog.
export function ActionButton({
  action, fields, children, confirm, variant = "outline", size = "default", className,
}: {
  action: FormAction;
  fields?: Record<string, string | undefined>;
  children: ReactNode;
  confirm?: { title: string; description: string; label?: string };
  variant?: "default" | "navy" | "outline" | "destructive" | "secondary" | "ghost";
  size?: "default" | "sm" | "lg";
  className?: string;
}) {
  const [, dispatch, pending] = useActionState(withToast(action), {});
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLFormElement>(null);
  const hydrated = useHydrated();
  return (
    <form ref={ref} action={dispatch} className="inline-flex">
      {Object.entries(fields ?? {}).map(([k, v]) => v !== undefined && <input key={k} type="hidden" name={k} value={v} />)}
      <Button
        type={confirm ? "button" : "submit"}
        variant={variant}
        size={size}
        disabled={pending || !hydrated}
        className={className}
        onClick={confirm ? () => setOpen(true) : undefined}
      >
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
        {children}
      </Button>
      {confirm && (
        <AlertDialog open={open} onOpenChange={setOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{confirm.title}</AlertDialogTitle>
              <AlertDialogDescription>{confirm.description}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setOpen(false);
                  ref.current?.requestSubmit();
                }}
              >
                {confirm.label ?? "Confirm"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </form>
  );
}

export function AutoSubmitSelect({ name, value, options, label }: { name: string; value?: string; options: { value: string; label: string }[]; label: string }) {
  return (
    <select aria-label={label} name={name} defaultValue={value ?? ""} className={cn(selectClass, "w-auto max-w-48 rounded-full border-transparent bg-muted")} onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      <option value="">{label}: all</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
  );
}

const BULK_FORM = "bulk-form";

export function BulkBar({ action, label, children }: { action: FormAction; label: string; children: ReactNode }) {
  const [, dispatch, pending] = useActionState(withToast(action), {});
  const hydrated = useHydrated();
  // The table holds other forms, and forms cannot nest, so row checkboxes join
  // this one through their form attribute.
  return (
    <>
      <form id={BULK_FORM} action={dispatch} className="flex items-center gap-2 border-b border-border bg-muted/60 px-4 py-2.5 sm:px-5">
        <span className="text-xs text-muted-foreground">Select rows, then</span>
        <Button type="submit" size="sm" variant="outline" disabled={pending || !hydrated}>{label}</Button>
      </form>
      {children}
    </>
  );
}

export function RowCheckbox({ value }: { value: string }) {
  return <input type="checkbox" form={BULK_FORM} name="ids" value={value} aria-label="Select row" className="size-4 rounded border-input accent-[var(--brand)]" />;
}
