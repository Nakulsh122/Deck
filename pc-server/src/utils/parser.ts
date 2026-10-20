export interface Shortcut {
  id: string;
  keys: string;
  command: string;
  folder: string;
}

export function parseSxhkdrc(content: string): Shortcut[] {
  const lines = content.split('\n');
  const shortcuts: Shortcut[] = [];
  
  let currentKeys = '';
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    
    // Ignore empty lines and comments
    if (!line.trim() || line.trim().startsWith('#')) continue;
    
    // If line doesn't start with space/tab, it's a keybinding
    if (!line.match(/^\s/)) {
      currentKeys = line.trim();
    } 
    // If it starts with space/tab and we have keys, it's the command
    else if (currentKeys && line.match(/^\s/)) {
      shortcuts.push({
        id: Math.random().toString(36).substr(2, 9),
        keys: currentKeys,
        command: line.trim(),
        folder: 'Imported', // Default folder
      });
      currentKeys = ''; // Reset for next
    }
  }
  
  return shortcuts;
}
