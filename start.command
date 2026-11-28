#!/bin/bash
# Double-click this file on a Mac (on Linux run ./start.command) to install and start the bot.
cd "$(dirname "$0")" || exit 1
echo
echo " === Mineflayer End Chunk Trail Follower ==="
echo

# 1. Node.js
if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "Node.js is not installed yet. Installing it with Homebrew..."
    brew install node
  fi
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed yet. Opening the Node.js website:"
  echo "download the LTS version, install it, then double-click start.command again."
  (open https://nodejs.org/ || xdg-open https://nodejs.org/) >/dev/null 2>&1
  read -r -p "Press Enter to close..."
  exit 1
fi

# 2. The bot's parts (first time only)
if [ ! -d node_modules/mineflayer ]; then
  echo "Installing the bot's parts. This takes a minute the first time..."
  if ! npm install --no-audit --no-fund; then
    echo "Installing failed. Check your internet connection and try again."
    read -r -p "Press Enter to close..."
    exit 1
  fi
fi

# 3. Setup questions (first time only)
if [ ! -f config.json ]; then
  node setup.js || { read -r -p "Press Enter to close..."; exit 1; }
fi

# 4. Start
echo "Starting the bot. Live map: http://localhost:3000   Type quit and press Enter to stop."
echo
node index.js
echo
read -r -p "The bot stopped. Press Enter to close..."
