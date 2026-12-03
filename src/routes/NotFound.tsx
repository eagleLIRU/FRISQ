import { Compass } from '../components/win95/icons';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/EmptyState';
import { useDocumentTitle } from '../lib/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page not found');
  return (
    <div className="panel mx-auto mt-10 max-w-lg">
      <EmptyState icon={<Compass className="size-5" aria-hidden />} title="That page does not exist" action={<Link to="/" className="text-sm text-accent underline-offset-4 hover:underline">Back to the dashboard</Link>}>
        The link may be mistyped or the scan may have been deleted.
      </EmptyState>
    </div>
  );
}
