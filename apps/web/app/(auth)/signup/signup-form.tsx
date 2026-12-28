'use client';

import { useActionState, useEffect, useRef, type JSX } from 'react';
import { useFormStatus } from 'react-dom';

import { signUpAction } from '../actions';
import { Field } from '../../../components/field';
import { Notice } from '../../../components/notice';
import { keepFields } from '../../../lib/submit-form';

/**
 * The sign-up form.
 *
 * The minimum length is stated beside the field rather than only enforced, and it
 * is 10 characters with no composition rule. That is `credentialsSchema`'s
 * decision and the reasoning is there: a "one symbol, one digit" rule measurably
 * pushes people toward `Password1!`, and NIST 800-63B has recommended against
 * them since 2017.
 *
 * `aria-describedby` ties the hint to the input, so a screen reader announces the
 * rule when the field is focused rather than leaving it as text somewhere nearby.
 */
export function SignupForm(): JSX.Element {
  const [result, action] = useActionState(signUpAction, null);
  const formRef = useRef<HTMLFormElement>(null);
  const fields = result && !result.ok ? result.fields : undefined;

  // To the first field that was refused, whose reason a screen reader then reads.
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('[aria-invalid]')?.focus();
  }, [result]);

  return (
    <form ref={formRef} action={action} onSubmit={keepFields(action)} noValidate>
      {fields === undefined && <Notice result={result} />}

      <Field
        label="Name"
        name="name"
        type="text"
        autoComplete="name"
        maxLength={120}
        required
        hint="Shown to the people on your boards and in each board’s history."
        error={fields?.name}
      />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        required
        error={fields?.email}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={10}
        required
        hint="At least 10 characters. Any characters will do."
        error={fields?.password}
      />

      <Submit />
    </form>
  );
}

function Submit(): JSX.Element {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="button button-primary" disabled={pending}>
      {pending ? 'Creating…' : 'Create account'}
    </button>
  );
}
