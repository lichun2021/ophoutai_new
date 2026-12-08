export const cardProducts = [
    { cardType: 'weekly', productName: '周卡', price: 88, dailyCoins: 888, days: 7 },
    { cardType: 'monthly', productName: '月卡', price: 328, dailyCoins: 648, days: 30 },
    { cardType: 'lifetime', productName: '终身卡', price: 980, dailyCoins: 500, days: null },
] as const;

export type CardType = (typeof cardProducts)[number]['cardType'];

export function getCardProduct(name: unknown) {
    return cardProducts.find(product => product.productName === name) ?? null;
}

export function getCardProductByType(type: unknown) {
    return cardProducts.find(product => product.cardType === type) ?? null;
}
