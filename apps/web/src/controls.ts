import { h, type FunctionalComponent } from 'vue';

/** A form of the interface: its controls are reached by name. */
export type EditorForm = HTMLFormElement & { elements: HTMLFormControlsCollection & Record<string, HTMLInputElement> & { agent: HTMLSelectElement } };
export type EditorControl = HTMLInputElement & { form: EditorForm };

interface FieldProps {
  name: string;
  label: string;
  value: unknown;
  placeholder?: string;
  required?: boolean;
}

const InputField: FunctionalComponent<FieldProps & { type: string }> = ({ label, ...input }) =>
  h('label', [label, h('input', input)]);

const TextAreaField: FunctionalComponent<FieldProps & { rows: number; maxlength: number }> = ({ label, ...input }) =>
  h('label', [label, h('textarea', input)]);

type Options = readonly (readonly unknown[])[];
const SelectField: FunctionalComponent<FieldProps & { options: Options }> = ({ label, options, value, name, required }) =>
  h('label', [label, h('select', { name, required }, options.map(([key, text]) =>
    h('option', { value: key, selected: String(value) === String(key) }, String(text ?? ''))))]);

// Attributes belong to the nested control, never to its label.
InputField.inheritAttrs = TextAreaField.inheritAttrs = SelectField.inheritAttrs = false;

export function field(name: string, label: string, value: unknown = '', { placeholder = '', required = true, type = 'text' } = {}) {
  return h(InputField, { name, label, value, placeholder, required, type });
}

export function area(name: string, label: string, value: unknown = '', placeholder = '', maxlength = 6000, rows = 4) {
  return h(TextAreaField, { name, label, value: String(value ?? ''), placeholder, maxlength, rows });
}

export function select(name: string, label: string, options: Options, current?: unknown, required = true) {
  return h(SelectField, { name, label, value: current, required, options });
}
