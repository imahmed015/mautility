import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { SERVICE_OPTIONS } from '../data/site';
import { useTurnstile } from '../hooks/useTurnstile';
import {
  EMAIL_REGEX,
  GENERIC_ERROR,
  SECURITY_CHECK_PENDING,
  WEB3FORMS_ACCESS_KEY,
  WEB3FORMS_ENDPOINT,
  submitToWeb3Forms,
} from '../lib/web3forms';

type FormState = {
  name: string;
  email: string;
  services: string[];
  rating: string;
  feedback: string;
  consentToPublish: boolean;
  // Only asked for (and only sent) when consentToPublish is ticked.
  credit: string;
  businessName: string;
};

type FormErrors = Partial<Record<keyof FormState, string>>;

const RATING_OPTIONS = ['Excellent', 'Good', 'Average', 'Poor'];

// How a published testimonial is attributed. The two options that show the business need
// its name, which is only asked for when one of them is chosen.
const CREDIT_OPTIONS = ['Name and business', 'Business only', 'Anonymous'];
const creditNeedsBusiness = (credit: string) => credit === 'Name and business' || credit === 'Business only';


const INITIAL_STATE: FormState = {
  name: '',
  email: '',
  services: [],
  rating: '',
  feedback: '',
  consentToPublish: false,
  credit: '',
  businessName: '',
};

// On-screen order of validated fields (matching each input's `name`) — see ContactForm.tsx.
const FIELD_ORDER: (keyof FormState)[] = ['name', 'email', 'rating', 'feedback', 'credit', 'businessName'];

function validate(values: FormState): FormErrors {
  const errors: FormErrors = {};

  if (!values.name.trim()) {
    errors.name = 'Please enter your name.';
  } else if (values.name.trim().length < 2) {
    errors.name = 'Please enter a valid name.';
  }

  if (!values.email.trim()) {
    errors.email = 'Please enter your email address.';
  } else if (!EMAIL_REGEX.test(values.email.trim())) {
    errors.email = 'Please enter a valid email address.';
  }

  if (!values.rating) {
    errors.rating = 'Please select a rating.';
  }

  if (!values.feedback.trim()) {
    errors.feedback = 'Please share some feedback before submitting.';
  } else if (values.feedback.trim().length < 10) {
    errors.feedback = 'Please provide a little more detail (at least 10 characters).';
  }

  if (values.consentToPublish) {
    if (!values.credit) {
      errors.credit = "Please choose how you'd like to be credited.";
    } else if (creditNeedsBusiness(values.credit) && !values.businessName.trim()) {
      errors.businessName = 'Please enter your business name.';
    }
  }

  return errors;
}

export default function FeedbackForm() {
  const [values, setValues] = useState<FormState>(INITIAL_STATE);
  const [errors, setErrors] = useState<FormErrors>({});
  const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
  const [serverMessage, setServerMessage] = useState('');
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const focusFirstError = useRef(false);

  // After a failed submit, focus the first invalid field once its error is rendered.
  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    const first = FIELD_ORDER.find((key) => errors[key]);
    const el = first ? formRef.current?.elements.namedItem(first) : null;
    // Radio groups come back as a RadioNodeList — focus the first option.
    const target = el instanceof RadioNodeList ? el[0] : el;
    if (target instanceof HTMLElement) target.focus();
  }, [errors]);
  const turnstileRef = useRef<HTMLDivElement>(null);
  const { token: turnstileToken, reset: resetTurnstile } = useTurnstile(
    turnstileRef,
    import.meta.env.PUBLIC_TURNSTILE_SITE_KEY,
  );

  const setField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const toggleService = (service: string) => {
    setValues((prev) => {
      const services = prev.services.includes(service)
        ? prev.services.filter((s) => s !== service)
        : [...prev.services, service];
      return { ...prev, services };
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const form = event.currentTarget;
    const honeypot = (form.elements.namedItem('botcheck') as HTMLInputElement | null)?.value;

    const validationErrors = validate(values);
    setErrors(validationErrors);

    if (Object.keys(validationErrors).length > 0) {
      focusFirstError.current = true;
      return;
    }

    if (honeypot) {
      setStatus('success');
      return;
    }

    // Submitting before the spam check has finished would just be rejected by Web3Forms.
    if (import.meta.env.PUBLIC_TURNSTILE_SITE_KEY && !turnstileToken) {
      setStatus('error');
      setServerMessage(SECURITY_CHECK_PENDING);
      return;
    }

    setStatus('sending');
    setServerMessage('');

    const result = await submitToWeb3Forms({
      subject: 'New private feedback — MA Utility Solutions website',
      from_name: values.name,
      name: values.name,
      email: values.email,
      services_used: values.services.join(', ') || '(not specified)',
      rating: values.rating,
      feedback: values.feedback,
      consent_to_publish_as_testimonial: values.consentToPublish ? 'YES' : 'No',
      ...(values.consentToPublish && {
        credit_testimonial_as: values.credit,
        ...(creditNeedsBusiness(values.credit) && { business_name: values.businessName.trim() }),
      }),
      'cf-turnstile-response': turnstileToken,
    });
    // Tokens are single-use — always get a fresh one, whatever the outcome.
    resetTurnstile();

    if (result.ok) {
      setStatus('success');
      setValues(INITIAL_STATE);
      setErrors({});
    } else {
      setStatus('error');
      setServerMessage(result.message);
    }
  };

  const fieldId = (name: string) => `${idPrefix}-${name}`;

  return (
    // Pre-hydration / no-JS fallback only — see ContactForm.tsx.
    <form
      ref={formRef}
      noValidate
      onSubmit={handleSubmit}
      className="space-y-6"
      method="POST"
      action={WEB3FORMS_ENDPOINT}
    >
      <input type="hidden" name="access_key" value={WEB3FORMS_ACCESS_KEY} />
      <input type="hidden" name="subject" value="New private feedback — MA Utility Solutions website" />

      {/* Honeypot field — hidden from real users; left blank by them, but bots tend to fill every field. */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor={fieldId('botcheck')}>Leave this field blank</label>
        <input type="text" id={fieldId('botcheck')} name="botcheck" tabIndex={-1} autoComplete="off" />
      </div>

      {/* Cloudflare Turnstile — spam protection. See ContactForm.tsx / useTurnstile.ts for wiring notes. */}
      {import.meta.env.PUBLIC_TURNSTILE_SITE_KEY && <div ref={turnstileRef} />}

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label htmlFor={fieldId('name')} className="field-label">
            Name <span className="text-amber-ink">*</span>
          </label>
          <input
            id={fieldId('name')}
            name="name"
            type="text"
            autoComplete="name"
            value={values.name}
            onChange={(e) => setField('name', e.target.value)}
            className={`field-input ${errors.name ? 'field-input-error' : ''}`}
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? fieldId('name-error') : undefined}
          />
          {errors.name && (
            <p id={fieldId('name-error')} className="field-error">
              {errors.name}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={fieldId('email')} className="field-label">
            Email <span className="text-amber-ink">*</span>
          </label>
          <input
            id={fieldId('email')}
            name="email"
            type="email"
            autoComplete="email"
            value={values.email}
            onChange={(e) => setField('email', e.target.value)}
            className={`field-input ${errors.email ? 'field-input-error' : ''}`}
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? fieldId('email-error') : undefined}
          />
          {errors.email && (
            <p id={fieldId('email-error')} className="field-error">
              {errors.email}
            </p>
          )}
        </div>
      </div>

      <fieldset>
        <legend className="field-label">Services you used</legend>
        <div className="flex flex-wrap gap-3">
          {SERVICE_OPTIONS.map((service) => {
            const checkboxId = fieldId(`service-${service}`);
            const checked = values.services.includes(service);
            return (
              <label
                key={service}
                htmlFor={checkboxId}
                className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${
                  checked ? 'border-amber bg-amber/15 text-navy' : 'border-slate-300 text-ink-light hover:border-amber/60'
                }`}
              >
                <input
                  id={checkboxId}
                  type="checkbox"
                  name="services"
                  value={service}
                  checked={checked}
                  onChange={() => toggleService(service)}
                  className="h-4 w-4 rounded border-slate-400 text-amber-dark focus:ring-amber"
                />
                {service}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="sm:max-w-xs">
        <label htmlFor={fieldId('rating')} className="field-label">
          Overall rating <span className="text-amber-ink">*</span>
        </label>
        <select
          id={fieldId('rating')}
          name="rating"
          value={values.rating}
          onChange={(e) => setField('rating', e.target.value)}
          className={`field-input ${errors.rating ? 'field-input-error' : ''}`}
          aria-invalid={!!errors.rating}
          aria-describedby={errors.rating ? fieldId('rating-error') : undefined}
        >
          <option value="">Select a rating…</option>
          {RATING_OPTIONS.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
        {errors.rating && (
          <p id={fieldId('rating-error')} className="field-error">
            {errors.rating}
          </p>
        )}
      </div>

      <div>
        <label htmlFor={fieldId('feedback')} className="field-label">
          Your feedback <span className="text-amber-ink">*</span>
        </label>
        <textarea
          id={fieldId('feedback')}
          name="feedback"
          rows={5}
          value={values.feedback}
          onChange={(e) => setField('feedback', e.target.value)}
          className={`field-input resize-y ${errors.feedback ? 'field-input-error' : ''}`}
          aria-invalid={!!errors.feedback}
          aria-describedby={errors.feedback ? fieldId('feedback-error') : undefined}
        />
        {errors.feedback && (
          <p id={fieldId('feedback-error')} className="field-error">
            {errors.feedback}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-navy/10 bg-navy/[0.03] p-4">
        <label htmlFor={fieldId('consent')} className="flex cursor-pointer items-start gap-3">
          <input
            id={fieldId('consent')}
            type="checkbox"
            name="consentToPublish"
            checked={values.consentToPublish}
            onChange={(e) => setField('consentToPublish', e.target.checked)}
            className="mt-0.5 h-4 w-4 flex-shrink-0 rounded border-slate-400 text-amber-dark focus:ring-amber"
          />
          <span className="text-sm text-ink">
            I'm happy for MA Utility Solutions to publish this feedback as a testimonial on the website.
          </span>
        </label>
        <p className="mt-2 pl-7 text-xs text-ink-light">
          This is optional and unticked by default. Feedback is otherwise kept private and is never published
          without this explicit consent.
        </p>

        {values.consentToPublish && (
          <div className="mt-4 space-y-4 pl-7">
            <fieldset aria-describedby={errors.credit ? fieldId('credit-error') : undefined}>
              <legend className="field-label">
                How would you like to be credited? <span className="text-amber-ink">*</span>
              </legend>
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {CREDIT_OPTIONS.map((option) => {
                  const radioId = fieldId(`credit-${option}`);
                  return (
                    <label key={option} htmlFor={radioId} className="flex cursor-pointer items-center gap-2 text-sm text-ink">
                      <input
                        id={radioId}
                        type="radio"
                        name="credit"
                        value={option}
                        checked={values.credit === option}
                        onChange={() => setField('credit', option)}
                        className="h-4 w-4 border-slate-400 text-amber-dark"
                      />
                      {option}
                    </label>
                  );
                })}
              </div>
              {errors.credit && (
                <p id={fieldId('credit-error')} className="field-error">
                  {errors.credit}
                </p>
              )}
            </fieldset>

            {creditNeedsBusiness(values.credit) && (
              <div>
                <label htmlFor={fieldId('businessName')} className="field-label">
                  Business name, as you'd like it shown <span className="text-amber-ink">*</span>
                </label>
                <input
                  id={fieldId('businessName')}
                  name="businessName"
                  type="text"
                  autoComplete="organization"
                  value={values.businessName}
                  onChange={(e) => setField('businessName', e.target.value)}
                  className={`field-input ${errors.businessName ? 'field-input-error' : ''}`}
                  aria-invalid={!!errors.businessName}
                  aria-describedby={errors.businessName ? fieldId('businessName-error') : undefined}
                />
                {errors.businessName && (
                  <p id={fieldId('businessName-error')} className="field-error">
                    {errors.businessName}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      <div>
        <button type="submit" disabled={status === 'sending'} className="btn-primary w-full sm:w-auto">
          {status === 'sending' ? 'Sending…' : 'Submit feedback'}
        </button>
        <p className="mt-3 text-xs leading-relaxed text-ink-light">
          We'll use these details to review your feedback and, only if you ticked the box above, to publish it as a
          testimonial. See our{' '}
          <a href="/privacy/" className="font-semibold text-navy underline hover:text-amber-ink">
            Privacy Policy
          </a>{' '}
          for how we handle your data.
        </p>
      </div>

      <div role="status" aria-live="polite">
        {status === 'success' && (
          <p className="rounded-lg bg-green-50 px-4 py-3 text-sm font-medium text-green-800 ring-1 ring-green-200">
            Thank you — your feedback has been received. We genuinely read every response.
          </p>
        )}
        {status === 'error' && (
          <p className="rounded-lg bg-red-50 px-4 py-3 text-sm font-medium text-red-700 ring-1 ring-red-200">
            {serverMessage || GENERIC_ERROR}
          </p>
        )}
      </div>
    </form>
  );
}
