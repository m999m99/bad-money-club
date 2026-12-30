// Written content for The Bad Money Club app: readiness tasks, scam tips and the "Spot the scam" quiz.
// General safety guidance only. Quiz messages are made-up illustrations of common scam
// patterns ([link] stands for a web link); they are not real messages from real senders.
window.BMC_CONTENT = {
  // [id, group, title, why, how]
  TASKS: [
    ['2fa-email', 'Accounts', 'Turn on two-step login for your email', 'Whoever controls your email can reset every other password.', 'In your email settings, look for "2-step verification" or "two-factor". An authenticator app is safer than SMS codes.'],
    ['unique-pw', 'Accounts', 'Use a different password for your bank and email', 'When one company is hacked, criminals try the same password everywhere else.', 'A password manager makes this easy, or use a long phrase that is unique to each account.'],
    ['auto-update', 'Accounts', 'Switch on automatic updates', 'Most attacks use security holes that already have a fix.', 'Turn on automatic updates for your phone, computer and apps.'],
    ['backup', 'Accounts', 'Back up your photos and documents', 'Ransomware, theft or a broken phone shouldn\u2019t mean losing everything.', 'Turn on cloud backup, or copy to a drive you keep unplugged.'],
    ['safe-word', 'Family', 'Agree a family safe word', 'AI can now copy a loved one\u2019s voice. A safe word beats a fake \u201cit\u2019s me, I need money\u201d call.', 'Pick a word only your family knows. Never text or post it. Ask for it on any urgent money call.'],
    ['contacts-paper', 'Family', 'Write key phone numbers on paper', 'If your phone dies or is stolen, most people can\u2019t remember a single number.', 'Family, doctor, bank, insurer. Keep a copy in your wallet and one at home.'],
    ['meet-point', 'Family', 'Pick a family meeting point', 'If phones are down, everyone knows where to go.', 'One spot near home and one outside your suburb or town.'],
    ['cash', 'Money', 'Keep a small cash stash at home', 'When card systems or bank apps go down, cash still works.', 'Small notes are best. Enough for a few days of food and fuel.'],
    ['second-pay', 'Money', 'Have a second way to pay', 'One bank outage or hacked card can leave you stuck.', 'A card from a second bank, or a backup card kept separately.'],
    ['bank-number', 'Money', 'Save your bank\u2019s real phone number', 'Scammers send texts with fake \u201ccall us now\u201d numbers.', 'Copy the number from the back of your card into your contacts.'],
    ['water', 'Home', 'Store 3 days of water', 'Water is the first thing you miss when the power or supply fails.', 'Common guidance is about 3 litres per person per day, plus extra for pets.'],
    ['torch', 'Home', 'Torch, spare batteries and a charged power bank', 'Phone torches drain the battery you need for calls.', 'Keep them together in one easy-to-find place.'],
    ['first-aid', 'Home', 'Check your first aid kit', 'Most kits are missing things or out of date.', 'Restock, and add a few days of any regular medicines.'],
    ['grab-bag', 'Home', 'Pack a grab-and-go bag', 'In an evacuation you may have minutes, not hours.', 'Documents, cash, charger, medicines, water, a change of clothes.'],
    ['credit-check', 'Money', 'Know how to freeze or ban your credit', 'If your ID is leaked, this stops loans being taken out in your name.', 'Search your country\u2019s credit reporting agencies for \u201ccredit freeze\u201d or \u201cban\u201d. In many places it\u2019s free.'],
  ],
  // Weekly scam tips: [title, body]
  TIPS: [
    ['The \u201cunpaid fee\u201d parcel text', 'A tiny fee ($1\u20133) to release a parcel is a classic trick to get your card details. Check deliveries in the courier\u2019s own app instead.'],
    ['\u201cHi Mum, new number\u201d', 'A message from an unknown number claiming to be your child, needing money fast. Call their old number or ask for your family safe word.'],
    ['Fake bank fraud calls', 'Your bank will never ask you to move money to a \u201csafe account\u201d. Hang up and call the number on the back of your card.'],
    ['Unpaid toll and fine texts', 'Texts threatening a big fine unless you pay a small toll now are almost always fake. Pay only through the official website you type in yourself.'],
    ['\u201cGuaranteed\u201d investment returns', 'Nobody can guarantee big monthly returns, especially in crypto. Ads with celebrities are usually fake.'],
    ['Tech support pop-ups', 'Real companies don\u2019t call or pop up to say your computer has a virus. Never let a stranger connect to your device.'],
    ['After a data breach', 'Scammers use leaked details to sound convincing. A message using your real name or address isn\u2019t proof it\u2019s genuine.'],
    ['Verification codes', 'Never read a one-time code to anyone, even if they say they\u2019re from your bank. That code is the key to your account.'],
  ],
  // Quiz: [sender, message, isScam, explanation]
  QUIZ: [
    ['Parcel Service', 'Your parcel is on hold due to an unpaid delivery fee of $1.99. Pay within 24 hours or it will be returned: [link]', true, 'Small fee, deadline and a link: the three signs of a parcel scam. Check deliveries in the courier\u2019s own app.'],
    ['Unknown number', 'Hi Mum, I dropped my phone and this is my new number. Can you help me pay a bill today? I\u2019ll pay you back tomorrow x', true, 'The \u201cnew number\u201d trick. Call the old number, or ask for your family safe word.'],
    ['Your Bank', 'You have a new secure message. Please open your banking app to read it.', false, 'No link, no urgency, and it tells you to use the app yourself. That\u2019s how real banks write. Still, open the app directly, not from a message.'],
    ['Security Alert', 'A payment of $849.00 was attempted on your card. If this wasn\u2019t you, call our fraud team now on the number below.', true, 'Fraud teams don\u2019t send you a number to call. Use the number on the back of your card.'],
    ['Streaming Service', 'Your payment failed. Update your details within 24 hours or your account will be closed: [link]', true, 'Urgency plus a link to \u201cupdate details\u201d. Log in through the app or website you type in yourself.'],
    ['Verify', 'Your verification code is 482913. Don\u2019t share this code with anyone.', false, 'Real if you just asked for it. If you didn\u2019t, someone may have your password: change it now.'],
    ['Tolls', 'FINAL NOTICE: You have an unpaid toll of $3.50. Pay now to avoid a $200 fine: [link]', true, 'Tiny amount, scary fine, link. Classic toll scam.'],
    ['+61 4xx xxx xxx', 'Congratulations! You\u2019ve won a $1,000 gift card. Claim in the next hour: [link]', true, 'You can\u2019t win a competition you never entered.'],
    ['Online Store', 'Your order has shipped! Track it any time in your account.', false, 'Real if you placed an order with that shop. No link to click, no request for details.'],
    ['Investments', 'Earn a guaranteed 30% a month with our AI crypto trading. Limited spots left!', true, 'Guaranteed returns don\u2019t exist. \u201cLimited spots\u201d is pressure.'],
    ['Tax Office', 'You owe unpaid tax. A warrant for your arrest will be issued today unless you pay with gift cards.', true, 'No government asks for gift cards. Threats of arrest are a pressure tactic.'],
    ['Tech Support', 'We detected a virus on your computer. Call Microsoft Support now on the number shown so we can fix it remotely.', true, 'Microsoft and Apple don\u2019t contact you about viruses. Never let a caller connect to your device.'],
  ],
};
