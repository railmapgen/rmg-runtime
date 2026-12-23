import config from './config';

const moduleStartTime = Date.now();

function getMsSinceStartUp(): number {
    const component = config.getComponent();
    const componentStartTime = window.localStorage.getItem(`${component}__startTime`);

    if (componentStartTime === null) {
        return Date.now() - moduleStartTime;
    } else {
        return Date.now() - Number(componentStartTime);
    }
}

export default { getMsSinceStartUp };
