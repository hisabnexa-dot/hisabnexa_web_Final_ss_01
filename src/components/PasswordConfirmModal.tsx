import React, { useEffect, useRef, useState } from 'react';
import { Lock, X, Eye, EyeOff, Loader2, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { Language } from '../types';

interface PasswordConfirmModalProps {
  isOpen: boolean;
  lang: Language;
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  requireResetAck?: boolean;
  onVerify: (password: string) => Promise<{ ok: boolean; error?: string }>;
  onSuccess: () => Promise<void> | void;
  onClose: () => void;
}

export const PasswordConfirmModal: React.FC<PasswordConfirmModalProps> = ({
  isOpen,
  lang,
  title,
  description,
  confirmLabel,
  danger = false,
  requireResetAck = false,
  onVerify,
  onSuccess,
  onClose,
}) => {
  const isBn = lang === 'bn';
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [ackChecked, setAckChecked] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setPassword('');
    setShowPass(false);
    setAckChecked(false);
    setSubmitting(false);
    setError('');
    window.setTimeout(() => inputRef.current?.focus(), 60);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmed = password.trim();
    if (!trimmed) {
      setError(
        isBn ? 'আপনার লগইন পাসওয়ার্ড বা পিন কোড লিখুন।' : 'Please enter your login password or PIN.'
      );
      inputRef.current?.focus();
      return;
    }
    if (requireResetAck && !ackChecked) {
      setError(
        isBn
          ? 'রিসেট নিশ্চিত করতে নিচের টিক চিহ্নে ক্লিক করুন।'
          : 'Please check the confirmation box below before resetting.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await onVerify(trimmed);
      if (!res.ok) {
        setError(
          res.error ||
            (isBn
              ? 'পাসওয়ার্ড / পিন কোড মিলেনি। সঠিক পাসওয়ার্ড দিয়ে আবার চেষ্টা করুন।'
              : 'Password / PIN does not match. Please try again.')
        );
        return;
      }
      await onSuccess();
      onClose();
    } catch (err: any) {
      setError(
        String(err?.message || '') ||
          (isBn ? 'যাচাই করতে সমস্যা হয়েছে। আবার চেষ্টা করুন।' : 'Verification failed. Try again.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-md bg-white rounded-3xl border border-[#EFE3E4] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`px-5 py-4 text-white flex items-center justify-between gap-3 ${
            danger ? 'bg-red-700' : 'bg-[#8C0D18]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              {danger ? <ShieldAlert className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </div>
            <h3 className="text-base font-extrabold truncate">{title}</h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/15 cursor-pointer disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p
            className={`text-xs sm:text-sm leading-relaxed font-medium rounded-2xl p-3 border ${
              danger
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-[#FDF6F6] border-[#F0E1E3] text-[#4B393B]'
            }`}
          >
            {description}
          </p>

          <div>
            <label className="block text-xs font-bold text-[#3D2C2E] mb-1.5">
              {isBn ? 'লগইন পাসওয়ার্ড / পিন কোড *' : 'Login Password / PIN *'}
            </label>
            <div className="relative">
              <input
                ref={inputRef}
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError('');
                }}
                placeholder={isBn ? 'পাসওয়ার্ড বা পিন কোড লিখুন' : 'Enter password or PIN'}
                autoComplete="current-password"
                disabled={submitting}
                className="w-full pl-3.5 pr-11 py-2.5 rounded-xl border border-[#DFCFD1] bg-[#FCF9F9] text-sm font-bold text-[#1F1214] focus:outline-none focus:border-[#8C0D18] focus:bg-white"
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPass((prev) => !prev)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#7D6669] hover:text-[#1F1214] cursor-pointer"
                aria-label={showPass ? 'Hide password' : 'Show password'}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {requireResetAck && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50/70 border border-red-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={ackChecked}
                onChange={(e) => {
                  setAckChecked(e.target.checked);
                  if (error) setError('');
                }}
                disabled={submitting}
                className="mt-0.5 w-4 h-4 accent-red-700 cursor-pointer"
              />
              <span className="text-xs font-bold text-red-900 leading-snug">
                {isBn
                  ? 'আমি বুঝেছি — ওয়েবসাইট এবং মোবাইল অ্যাপ দুই জায়গা থেকেই আমার সব স্টক, বিক্রি, ইনভয়েস, খরচ, বাকি ও ক্যাশের হিসাব মুছে নতুন করে শুরু হবে।'
                  : 'I understand — all my products, sales, invoices, expenses, dues, and cash data will be wiped from both Web and Mobile App.'}
              </span>
            </label>
          )}

          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-3.5 py-2.5 text-xs font-bold">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl border border-[#DFCFD1] bg-white hover:bg-[#FAF4F4] text-sm font-bold text-[#4B393B] cursor-pointer disabled:opacity-50"
            >
              {isBn ? 'বাতিল' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-white text-sm font-extrabold cursor-pointer disabled:opacity-60 transition-colors ${
                danger
                  ? 'bg-red-700 hover:bg-red-800'
                  : 'bg-[#8C0D18] hover:bg-[#700912]'
              }`}
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>
                {submitting
                  ? isBn
                    ? 'যাচাই হচ্ছে...'
                    : 'Verifying...'
                  : confirmLabel}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
