import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';

interface PagePlaceholderProps {
  title: string;
  description: string;
  phase: string;
}

export function PagePlaceholder({ title, description, phase }: PagePlaceholderProps) {
  return (
    <Card className="max-w-3xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <Badge>{phase}</Badge>
      </div>
      <p className="text-sm text-textSecondary">{description}</p>
    </Card>
  );
}
