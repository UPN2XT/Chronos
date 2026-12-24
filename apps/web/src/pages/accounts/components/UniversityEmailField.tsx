import { SymbolIcon as Icon } from "./SymbolIcon";
import { inputClasses, inputIconClasses } from "./auth-styles";

export function UniversityEmailField({
  email,
  setEmail,
  disabled,
}: {
  email: string;
  setEmail: (email: string) => void;
  disabled: boolean;
  reset?: boolean;
}) {
  return (
    <div className="grid min-w-0 gap-2">
      <label className="text-sm font-semibold text-ink" htmlFor="auth-email">
        University email
      </label>
      <div className="group relative flex items-center">
        <Icon name="mail" className={inputIconClasses} />
        <input
          className={`${inputClasses} pr-4 pl-11`}
          id="auth-email"
          type="email"
          autoComplete="username"
          required
          value={email}
          disabled={disabled}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@university.edu"
        />
      </div>
    </div>
  );
}
