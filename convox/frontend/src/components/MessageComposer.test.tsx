import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MessageComposer } from './MessageComposer';

describe('MessageComposer', () => {
  it('renders composer action buttons', () => {
    render(<MessageComposer onSend={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Attach file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Insert emoji' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Canned responses' })).toBeInTheDocument();
  });

  it('calls onAttach when attach button is clicked', () => {
    const onAttach = vi.fn();
    render(<MessageComposer onSend={vi.fn()} onAttach={onAttach} />);
    fireEvent.click(screen.getByRole('button', { name: 'Attach file' }));
    expect(onAttach).toHaveBeenCalledTimes(1);
  });

  it('calls onEmoji when emoji button is clicked', () => {
    const onEmoji = vi.fn();
    render(<MessageComposer onSend={vi.fn()} onEmoji={onEmoji} />);
    fireEvent.click(screen.getByRole('button', { name: 'Insert emoji' }));
    expect(onEmoji).toHaveBeenCalledTimes(1);
  });

  it('calls onCanned when canned responses button is clicked', () => {
    const onCanned = vi.fn();
    render(<MessageComposer onSend={vi.fn()} onCanned={onCanned} />);
    fireEvent.click(screen.getByRole('button', { name: 'Canned responses' }));
    expect(onCanned).toHaveBeenCalledTimes(1);
  });

  it('sends message on Enter', async () => {
    const onSend = vi.fn().mockResolvedValue(undefined);
    render(<MessageComposer onSend={onSend} />);
    const input = screen.getByLabelText('Message body');
    fireEvent.change(input, { target: { value: 'Hello there' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
    expect(onSend).toHaveBeenCalledWith('Hello there');
  });

  it('does not send empty message', () => {
    const onSend = vi.fn();
    render(<MessageComposer onSend={onSend} />);
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(onSend).not.toHaveBeenCalled();
  });
});
