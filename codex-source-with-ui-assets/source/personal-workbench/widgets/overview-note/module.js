export default {
  id: 'overview-note',
  apiVersion: 1,
  render(context) {
    const article=document.createElement('article');
    article.className='registered-widget overview-note-widget';
    article.innerHTML='<h3>自定义备注</h3><p>这是通过 widgets manifest 注册的示例模块。</p>';
    return article;
  }
};
