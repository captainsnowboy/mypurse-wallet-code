# MyPurse wallet code

[MyPurse](https://mypurse-cc.vercel.app) shows what you hold on Canton. This is the code it uses to connect to your wallet, so anyone can check that it **only reads**.

The rest of the app is not here.

## What it asks your wallet

| It asks | Why |
| --- | --- |
| To connect | You say yes in your wallet |
| Your address | To know which holdings are yours |
| Your holdings | To add them up |
| To disconnect | When you remove the wallet |

## What it never does

- Ask for your secret words or private key
- Ask your wallet to sign anything
- Send, swap or move coins

If a page ever asks you to approve a payment for MyPurse, say no. It is not us.

## Check it yourself

You need [Node.js](https://nodejs.org).

```
npm ci --ignore-scripts
npm test
```

The test connects pretend wallets that write down everything they are asked. One question outside the list and it fails. It also runs here on every change.

## The files

| File | Wallet |
| --- | --- |
| `loop-connect.ts` | Loop |
| `console-wallet.ts` | Console |
| `web-wallets.ts` | Walley, Cauri, Fluvia |
| `canton-wallets.ts` | Other Canton wallets in your browser |
| `walletconnect.ts` | Phone wallets by WalletConnect (not switched on yet) |
| `wallet-read.ts`, `symbols.ts` | Turn the wallet's answer into a list of coins |
| `content-policy.ts` | What the browser lets a MyPurse page do |
| `plugin/partners.ts` | Apps that may keep a purse up to date. Empty until the first one is checked |

They are copied from the app unchanged. `FINGERPRINTS.txt` has a fingerprint of each one.

## What this does not prove

- Nobody can fully prove that a website runs the code it shows. To see for yourself, open MyPurse on a computer, open the browser's Network tab and connect a wallet.
- The wallets' own kits can ask for signatures. MyPurse uses them but never calls that part. The test checks this.
- The wallets and their kits are made by other teams. We do not check their code.
- This has not been reviewed by an outside security company.

Found a problem? Write to mypursecc@gmail.com.
